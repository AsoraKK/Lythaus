import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/features/authenticity/case_upload.dart';

class _Transport implements HttpClientAdapter {
  int calls = 0;
  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? body,
    Future<void>? cancelFuture,
  ) async {
    calls++;
    expect(options.headers['Authorization'], 'Bearer private-fixture');
    expect(options.followRedirects, false);
    expect(await body!.expand((chunk) => chunk).toList(), [0, 255, 3]);
    return ResponseBody.fromString('', 201);
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  test('only the exact same-origin case URL can receive the session', () async {
    final api = Uri.parse('https://api.example.test/api');
    const casePath =
        '/api/authenticity/cases/01990000-0000-7000-8000-000000000111';
    final transport = _Transport();
    var credentials = 0;
    Future<void> send(String url, {String expectedPath = casePath}) =>
        putCaseImage(
          target: Uri.parse(url),
          api: api,
          casePath: expectedPath,
          token: () async {
            credentials++;
            return 'private-fixture';
          },
          uploadClient: () => Dio()..httpClientAdapter = transport,
          bytes: Uint8List.fromList([0, 255, 3]),
          mime: 'image/png',
          progress: (_, _) {},
        );
    for (final invalid in [
      'http://api.example.test$casePath/bytes',
      'https://other.example.test$casePath/bytes',
      'https://api.example.test:8443$casePath/bytes',
      'https://api.example.test$casePath/bytes?redirect=other',
      'https://api.example.test$casePath',
      'https://user@api.example.test$casePath/bytes',
    ]) {
      await expectLater(send(invalid), throwsStateError);
    }
    await expectLater(
      send(
        'https://api.example.test/api/account/bytes',
        expectedPath: '/api/account',
      ),
      throwsStateError,
    );
    expect(credentials, 0);
    await send('https://api.example.test$casePath/bytes');
    expect(credentials, 1);
    expect(transport.calls, 1);
  });
}
