import 'dart:async';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/features/auth/application/auth_session_revision.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/support/application/support_feedback_providers.dart';
import 'package:lythaus/features/support/application/support_feedback_api.dart';

class _CountingAdapter implements HttpClientAdapter {
  _CountingAdapter({this.statusCode = 200});

  final int statusCode;
  int requests = 0;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests += 1;
    return ResponseBody.fromString('{}', statusCode);
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  test(
    'private suggestion pages and mutations are bound to the active session',
    () async {
      final dio = Dio();
      final requests = <RequestOptions>[];
      const id = '018f0000-0000-7000-8000-000000000001';
      final source = StateController<Object?>(null);
      addTearDown(source.dispose);
      addTearDown(dio.close);
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (request, handler) {
            requests.add(request);
            handler.resolve(
              Response<dynamic>(
                requestOptions: request,
                statusCode: request.method == 'GET' ? 200 : 201,
                data: {
                  'request': {
                    'id': id,
                    'kind': 'suggestion',
                    'state': 'submitted',
                    'category': 'navigation',
                    'title': 'Keyboard focus',
                    'revision': 2,
                  },
                  'recordId': id,
                  'replayed': false,
                },
              ),
            );
          },
        ),
      );
      final container = ProviderContainer(
        overrides: [
          authSessionRevisionProvider.overrideWith(
            (ref) => AuthSessionRevision(source),
          ),
          secureDioProvider.overrideWithValue(dio),
          jwtProvider.overrideWith((ref) async => 'synthetic'),
        ],
      );
      addTearDown(container.dispose);
      final sub = container.listen(supportFeedbackClientProvider, (_, __) {});
      final client = sub.read();
      await client.getOptions();
      await client.list(kind: 'suggestion', limit: 3, cursor: 'next');
      await client.detail(kind: 'suggestion', requestId: id, messageBefore: 4);
      await client.submit(
        kind: 'suggestion',
        body: {'title': 'Keyboard focus'},
        idempotencyKey: 'submit',
      );
      final reply = await client.reply(
        kind: 'suggestion',
        requestId: id,
        expectedRevision: 1,
        message: 'Thanks',
        idempotencyKey: 'reply',
      );
      expect(reply['recordId'], id);
      expect(requests.first.path, '/api/support/options');
      expect(requests[1].queryParameters, {'limit': 3, 'cursor': 'next'});
      expect(requests[2].queryParameters, {'messageBefore': 4});
      expect(requests.last.path, '/api/support/suggestions/$id/messages');
      expect(requests.last.headers['Idempotency-Key'], 'reply');
      expect(requests.last.data, {'expectedRevision': 1, 'message': 'Thanks'});
      expect(
        requests.every(
          (r) =>
              r.headers['Authorization'] == 'Bearer synthetic' &&
              r.headers['Cache-Control'] == 'no-store',
        ),
        isTrue,
      );
      source.state = 'another account';
      expect(client.isCurrentSession, isFalse);
      sub.close();
    },
  );
  test(
    'stale responses, malformed data and API errors are never exposed as success',
    () async {
      final dio = Dio();
      addTearDown(dio.close);
      var active = true;
      final client = DioSupportFeedbackClient(
        dio: dio,
        accessToken: () async => 'synthetic',
        isCurrentSession: () => active,
      );
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (request, handler) {
            if (request.path.endsWith('/options')) {
              handler.resolve(
                Response<dynamic>(requestOptions: request, data: 'bad format'),
              );
              return;
            }
            if (request.path.endsWith('/problems')) {
              handler.reject(
                DioException(
                  requestOptions: request,
                  response: Response<dynamic>(
                    requestOptions: request,
                    statusCode: 403,
                    data: {'error': 'owner_required'},
                  ),
                ),
              );
              return;
            }
            active = false;
            handler.resolve(
              Response<dynamic>(
                requestOptions: request,
                data: {'items': <Object?>[]},
              ),
            );
          },
        ),
      );
      await expectLater(
        client.getOptions(),
        throwsA(
          isA<SupportFeedbackApiException>().having(
            (e) => e.statusCode,
            'status',
            503,
          ),
        ),
      );
      await expectLater(
        client.list(kind: 'problem', limit: 1),
        throwsA(
          isA<SupportFeedbackApiException>().having(
            (e) => e.code,
            'code',
            'owner_required',
          ),
        ),
      );
      await expectLater(
        client.list(kind: 'suggestion', limit: 1),
        throwsA(
          isA<SupportFeedbackApiException>().having(
            (e) => e.statusCode,
            'status',
            401,
          ),
        ),
      );
      await expectLater(
        client.getOptions(),
        throwsA(
          isA<SupportFeedbackApiException>().having(
            (e) => e.statusCode,
            'status',
            401,
          ),
        ),
      );
      expect(() => client.list(kind: 'unknown', limit: 1), throwsArgumentError);
    },
  );
  test(
    'non-contract mutation statuses cannot be reported as success',
    () async {
      final adapter = _CountingAdapter(statusCode: 202);
      final dio = Dio()..httpClientAdapter = adapter;
      addTearDown(dio.close);
      final client = DioSupportFeedbackClient(
        dio: dio,
        accessToken: () async => 'synthetic-token',
        isCurrentSession: () => true,
      );

      await expectLater(
        client.submit(
          kind: 'problem',
          body: const <String, dynamic>{'title': 'Synthetic report'},
          idempotencyKey: 'synthetic-idempotency-key',
        ),
        throwsA(
          isA<SupportFeedbackApiException>().having(
            (error) => error.statusCode,
            'statusCode',
            503,
          ),
        ),
      );
      expect(adapter.requests, 1);
    },
  );

  test('mutation validation rejects identifiers outside the API contract', () {
    final malformed = <String, dynamic>{
      'request': <String, dynamic>{
        'id': 'not-a-uuid',
        'kind': 'problem',
        'category': 'display',
        'title': 'Synthetic report',
        'revision': 1,
        'state': 'submitted',
      },
      'recordId': 'also-not-a-uuid',
      'replayed': false,
    };

    expect(
      () => validateSupportFeedbackMutationResult(malformed, kind: 'problem'),
      throwsA(isA<SupportFeedbackApiException>()),
    );
  });

  test(
    'cancel while resolving the session token prevents the HTTP request',
    () async {
      final token = Completer<String?>();
      final adapter = _CountingAdapter();
      final dio = Dio()..httpClientAdapter = adapter;
      addTearDown(dio.close);
      final client = DioSupportFeedbackClient(
        dio: dio,
        accessToken: () => token.future,
        isCurrentSession: () => true,
      );

      final pending = client.list(kind: 'problem', limit: 20);
      await Future<void>.delayed(Duration.zero);
      client.cancelPending();
      await expectLater(
        pending.timeout(const Duration(seconds: 1)),
        throwsA(isA<SupportFeedbackCancelled>()),
      );
      token.complete('synthetic-token');
      expect(adapter.requests, 0);
    },
  );
}
