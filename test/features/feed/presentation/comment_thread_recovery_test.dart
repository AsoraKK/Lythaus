import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/content_mutation.dart';
import 'package:lythaus/features/feed/application/content_recovery_storage.dart';
import 'package:lythaus/features/feed/presentation/comment_thread_screen.dart';
import 'package:lythaus/features/feed/presentation/content_submission_gate.dart';

import '../../../helpers/content_recovery.dart';
import '../../../helpers/feed_session.dart';

const _scope = 'comment-create:reader:news';

Map<String, dynamic> _comment(String id, {String? parent, int replies = 0}) => {
  'id': id,
  'createdAt': '2026-12-12T00:00:00Z',
  'authorId': 'writer',
  'authorUsername': 'Writer',
  'body': 'Story $id',
  'moderationState': 'allowed',
  'declaredCreationMode': 'human',
  'replyCount': replies,
  'conversationId': 'root',
  'parentId': parent,
};

class _Thread {
  final storage = MemoryContentRecoveryStorage();
  final requests = <RequestOptions>[];
  final dio = Dio();
  String? token = 'synthetic-token';
  late final ProviderContainer container;
  ContentMutationRegistry get journal =>
      container.read(contentMutationRegistryProvider);
  Map<String, dynamic> Function(RequestOptions) response = (_) => {
    'items': <Object>[],
  };

  _Thread() {
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (request, handler) {
          requests.add(request);
          try {
            handler.resolve(
              Response<Map<String, dynamic>>(
                requestOptions: request,
                statusCode: 200,
                data: response(request),
              ),
            );
          } on DioException catch (e) {
            handler.reject(e);
          }
        },
      ),
    );
    container = ProviderContainer(
      overrides: [
        secureDioProvider.overrideWithValue(dio),
        contentSubmissionPresentationEnabledProvider.overrideWithValue(true),
        contentRecoveryStorageProvider.overrideWithValue(storage),
        currentUserProvider.overrideWithValue(feedTestUser('reader')),
        jwtProvider.overrideWith((_) async => token),
      ],
    );
    addTearDown(container.dispose);
  }

  Future<String> pending(String scope, Map<String, dynamic> body) async {
    await journal.refresh();
    final attempt = await journal.beginDurable(scope, body);
    await journal.finishDurable(attempt, uncertain: true);
    return attempt.key;
  }

  Future<void> open(WidgetTester tester, {String? initial}) async {
    await tester.binding.setSurfaceSize(const Size(800, 1050));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (_) => CommentThreadScreen(
                      postId: 'news',
                      initialCommentId: initial,
                    ),
                  ),
                ),
                child: const Text('Open thread'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open thread'));
    await tester.pumpAndSettle();
  }
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

DioException _denial(RequestOptions request) => DioException(
  requestOptions: request,
  type: DioExceptionType.badResponse,
  response: Response<Map<String, dynamic>>(
    requestOptions: request,
    statusCode: 403,
    data: {
      'error': {'message': 'Access revoked'},
    },
  ),
);

void main() {
  testWidgets(
    'a malformed page can be retried without duplicating already loaded comments',
    (tester) async {
      final thread = _Thread();
      var pages = 0;
      thread.response = (request) {
        if (request.queryParameters['cursor'] == 'next') {
          if (pages++ == 0) return {'items': 'invalid'};
          return {
            'items': [_comment('23'), _comment('final')],
          };
        }
        return {
          'items': [
            for (var i = 0; i < 24; i++) _comment('$i'.padLeft(2, '0')),
          ],
          'nextCursor': 'next',
        };
      };
      await thread.open(tester);
      final list = tester.widget<ListView>(find.byType(ListView)).controller!;
      list.jumpTo(list.position.maxScrollExtent);
      await tester.pumpAndSettle();
      expect(
        find.text('Unable to load more comments right now.'),
        findsOneWidget,
      );
      await _tap(tester, find.text('Retry'));
      await tester.scrollUntilVisible(
        find.text('Story final'),
        300,
        scrollable: find.descendant(
          of: find.byType(ListView),
          matching: find.byType(Scrollable),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        tester.widget<ListView>(find.byType(ListView)).semanticChildCount,
        25,
      );
      expect(find.text('Story 23'), findsOneWidget);
      expect(find.text('Story final'), findsOneWidget);
      expect(pages, 2);
    },
  );

  testWidgets(
    'incomplete first page can be retried without exposing stale body text',
    (tester) async {
      final thread = _Thread();
      thread.response = (_) => {'items': 'invalid'};
      await thread.open(tester);
      expect(find.text('Unable to load comments right now.'), findsOneWidget);
      thread.response = (_) => {
        'items': [
          {
            ..._comment('root')..remove('createdAt'),
            'created_at': '2026-05-04T00:00:00Z',
          },
          {
            ..._comment('reply', parent: 'missing')..remove('createdAt'),
            'replyToAuthorId': 'other',
          },
        ],
      };
      await _tap(tester, find.text('Retry'));
      expect(find.text('Story root'), findsOneWidget);
      expect(find.text('Story reply'), findsOneWidget);
      expect(find.textContaining('Replying to'), findsOneWidget);
    },
  );

  testWidgets(
    'signing out redacts an uncertain reply but retains its original routing',
    (tester) async {
      final thread = _Thread();
      await thread.pending(_scope, {
        'body': 'Private text',
        'declaredCreationMode': 'human',
        'parentId': 'parent',
      });
      thread.journal.activate(null);
      await thread.journal.ready;
      thread.journal.activate('reader');
      await thread.journal.ready;
      await thread.open(tester);
      expect(find.textContaining('Re-enter the same text'), findsOneWidget);
      expect(find.text('Private text'), findsNothing);
      expect(find.text('Saved reply target retained.'), findsOneWidget);
      expect(thread.requests.every((r) => r.method == 'GET'), isTrue);
    },
  );
  testWidgets(
    'recovered deletion confirms the original id and reuses the original key',
    (tester) async {
      final thread = _Thread();
      const scope = 'comment:reader:gone';
      final key = await thread.pending(scope, {
        'method': 'DELETE',
        'postId': 'news',
      });
      var confirms = false;
      thread.response = (request) => request.method == 'DELETE'
          ? {'commentId': confirms ? 'gone' : 'another', 'deleted': true}
          : {'items': <Object>[]};
      await thread.open(tester);
      await _tap(tester, find.text('Retry saved comment deletion'));
      expect(find.textContaining('Deletion was not confirmed'), findsOneWidget);
      expect(thread.journal.pending(scope), isNotNull);
      confirms = true;
      await _tap(tester, find.text('Retry'));
      final deletes = thread.requests.where((r) => r.method == 'DELETE');
      expect(deletes.map((r) => r.path), [
        '/api/comments/gone',
        '/api/comments/gone',
      ]);
      expect(deletes.map((r) => r.headers['Idempotency-Key']), [key, key]);
      expect(thread.journal.pending(scope), isNull);
      expect(find.text('Retry saved comment deletion'), findsNothing);
    },
  );

  testWidgets(
    'an expired session releases controls and retains the pending deletion',
    (tester) async {
      final thread = _Thread()..token = null;
      const scope = 'comment:reader:gone';
      await thread.pending(scope, {'method': 'DELETE', 'postId': 'news'});
      await thread.open(tester);
      await _tap(tester, find.text('Retry saved comment deletion'));
      expect(thread.requests.every((r) => r.method == 'GET'), isTrue);
      expect(thread.journal.pending(scope), isNotNull);
      expect(
        tester
            .widget<TextButton>(
              find.widgetWithText(TextButton, 'Retry saved comment deletion'),
            )
            .onPressed,
        isNotNull,
      );
      await tester.enterText(find.byType(TextField), 'A draft');
      await tester.pumpAndSettle();
      await _tap(tester, find.text('My own words'));
      await _tap(tester, find.byTooltip('Send reply'));
      expect(find.text('Sign in to comment.'), findsOneWidget);
      expect(thread.requests.every((r) => r.method == 'GET'), isTrue);
    },
  );

  testWidgets(
    'going back protects the draft if clearing device storage fails',
    (tester) async {
      final thread = _Thread();
      await thread.open(tester);
      await tester.enterText(find.byType(TextField), 'Draft');
      await tester.pumpAndSettle();
      await tester.pageBack();
      await tester.pumpAndSettle();
      await _tap(tester, find.text('Keep editing'));
      expect(thread.journal.draft(_scope)?['body'], 'Draft');
      thread.storage.failWrites = true;
      await tester.pageBack();
      await tester.pumpAndSettle();
      await _tap(tester, find.text('Discard'));
      expect(find.textContaining('draft could not be cleared'), findsOneWidget);
      expect(find.text('Draft'), findsOneWidget);
      expect(thread.requests.every((r) => r.method == 'GET'), isTrue);
    },
  );

  testWidgets('discarding a draft removes the saved body and exits', (
    tester,
  ) async {
    final thread = _Thread();
    await thread.open(tester);
    await tester.enterText(find.byType(TextField), 'Draft');
    await tester.pumpAndSettle();
    await tester.pageBack();
    await tester.pumpAndSettle();
    await _tap(tester, find.text('Discard'));
    expect(find.text('Open thread'), findsOneWidget);
    expect(thread.journal.draft(_scope), isNull);
  });

  for (final mode in ['human', 'ai_assisted']) {
    testWidgets(
      'an uncertain $mode reply keeps its parent and idempotency key',
      (tester) async {
        final thread = _Thread();
        final payload = {
          'body': 'Short reply',
          'declaredCreationMode': mode,
          'parentId': 'parent',
        };
        final key = await thread.pending(_scope, payload);
        thread.response = (r) => r.method == 'POST'
            ? {...payload, 'id': 'accepted', 'moderationState': 'under_review'}
            : {'items': <Object>[]};
        await thread.open(tester);
        expect(find.text('Saved reply target retained.'), findsOneWidget);
        expect(
          tester.widget<TextField>(find.byType(TextField)).enabled,
          isFalse,
        );
        expect(thread.requests.every((r) => r.method == 'GET'), isTrue);
        await _tap(tester, find.text('Retry same comment'));
        final write = thread.requests.singleWhere((r) => r.method == 'POST');
        expect(write.data, payload);
        expect(write.headers['Idempotency-Key'], key);
        expect(thread.journal.pending(_scope), isNull);
      },
    );
  }

  testWidgets('an assisted comment at 250 characters is held before sending', (
    tester,
  ) async {
    final thread = _Thread();
    await thread.open(tester);
    await tester.enterText(find.byType(TextField), 'a' * 250);
    await tester.pumpAndSettle();
    await _tap(tester, find.text('I used AI'));
    await _tap(tester, find.byTooltip('Send reply'));
    expect(find.textContaining('cannot exceed 249'), findsOneWidget);
    expect(thread.requests.every((r) => r.method == 'GET'), isTrue);
  });

  testWidgets(
    'a failed reply refresh can be retried and a revoked conversation is cleared',
    (tester) async {
      final thread = _Thread();
      final root = _comment('root', replies: 1);
      final reply = _comment('child', parent: 'root');
      var requestNumber = 0;
      thread.response = (request) {
        if (request.queryParameters['conversationId'] == null) {
          return {
            'items': [root],
            'capabilities': {'conversations': true, 'nestedReplies': true},
          };
        }
        switch (requestNumber++) {
          case 0:
            return {
              'items': [reply],
            };
          case 1:
            return {
              'items': [reply],
              'revalidatedItems': [root],
              'refreshCursor': 'refresh',
            };
          case 2:
            return {
              'items': <Object>[],
              'revalidatedItems': [root],
            };
          default:
            throw _denial(request);
        }
      };
      await thread.open(tester);
      await _tap(tester, find.text('View 1 replies'));
      expect(find.text('Story child'), findsNothing);
      await _tap(tester, find.text('Retry replies'));
      expect(find.text('Story child'), findsOneWidget);
      await _tap(tester, find.text('Hide replies'));
      await _tap(tester, find.text('View 1 replies'));
      expect(requestNumber, 2);
      await _tap(tester, find.text('Check for new replies'));
      expect(thread.requests.last.queryParameters['cursor'], 'refresh');
      expect(find.text('Story child'), findsNothing);
      await _tap(tester, find.text('Check for new replies'));
      expect(find.text('This conversation is unavailable.'), findsOneWidget);
      expect(find.text('Story root'), findsNothing);
      await _tap(tester, find.text('Retry'));
      await _tap(tester, find.text('Oldest'));
      await _tap(tester, find.text('Newest'));
      expect(thread.requests.last.queryParameters['sort'], 'newest');
    },
  );

  testWidgets('deep links never leave restricted conversations on screen', (
    tester,
  ) async {
    final thread = _Thread();
    thread.response = (request) {
      if (request.queryParameters.containsKey('targetId')) {
        throw _denial(request);
      }
      return {
        'items': [_comment('root')],
        'capabilities': {'conversations': true},
      };
    };
    await thread.open(tester, initial: 'missing');
    expect(find.text('Access revoked'), findsOneWidget);
    expect(find.text('Story root'), findsNothing);
    expect(find.text('This reply target is unavailable.'), findsOneWidget);
  });

  testWidgets('a legacy flat response can still open a highlighted comment', (
    tester,
  ) async {
    final thread = _Thread();
    thread.response = (_) => {
      'items': [_comment('root'), _comment('target')],
    };
    await thread.open(tester, initial: 'target');
    expect(find.text('Story target'), findsOneWidget);
    expect(thread.requests, hasLength(1));
  });
}
