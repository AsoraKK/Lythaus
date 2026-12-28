import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/content_recovery_storage.dart';
import 'package:lythaus/features/feed/application/feed_actions_service.dart';
import 'package:lythaus/features/feed/presentation/comment_thread_screen.dart';
import 'package:lythaus/features/reactions/application/contribution_feedback_controller.dart';
import 'package:lythaus/state/models/feed_models.dart';
import 'package:lythaus/ui/components/interactive_feed_card.dart';
import '../helpers/content_recovery.dart';
import '../helpers/feed_session.dart';

class _FeedApi {
  final reads = <RequestOptions>[];
  final writes = <RequestOptions>[];
  bool saved = false;
  bool useful = false;
  bool muted = false;
  bool failReads = false;
  int? writeError;

  Dio client() {
    final dio = Dio();
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (request, handler) {
          final read = request.method == 'GET';
          (read ? reads : writes).add(request);
          final error = read ? (failReads ? 503 : null) : writeError;
          if (error != null) {
            handler.reject(
              DioException(
                requestOptions: request,
                response: Response<void>(
                  requestOptions: request,
                  statusCode: error,
                ),
                type: DioExceptionType.badResponse,
              ),
            );
            return;
          }
          final data = <String, dynamic>{};
          if (read) {
            if (request.path == '/bookmarks') {
              data['items'] = [
                if (saved) {'postId': 'post'},
              ];
            } else if (request.path == '/mutes') {
              data['items'] = [
                if (muted) {'userId': 'author'},
              ];
            } else if (request.path == '/posts/post') {
              data.addAll({
                'id': 'post',
                'viewerReaction': useful ? 'insightful' : null,
              });
            } else {
              data['items'] = <Object>[];
            }
          } else if (request.path.startsWith('/bookmarks')) {
            saved = request.method == 'POST';
            data.addAll({'postId': 'post', 'bookmarked': saved});
          } else if (request.path.endsWith('/reactions')) {
            useful = request.method == 'POST';
            data.addAll({
              'postId': 'post',
              'reactionType': 'insightful',
              'removed': true,
            });
          } else if (request.path == '/mutes') {
            muted = true;
            data.addAll({'userId': 'author', 'muted': true});
          } else if (request.path == '/flags') {
            data['flagId'] = 'flag-1';
          }
          handler.resolve(
            Response<Map<String, dynamic>>(
              requestOptions: request,
              statusCode: 200,
              data: data,
            ),
          );
        },
      ),
    );
    return dio;
  }
}

void main() {
  late _FeedApi api;
  late FeedTestAuth auth;
  late ProviderContainer container;
  Future<void> mount(
    WidgetTester tester, {
    bool guest = false,
    String? source,
    bool own = false,
    VoidCallback? onEdit,
    String? explanation,
  }) async {
    api = _FeedApi();
    auth = FeedTestAuth(guest ? null : feedTestUser(own ? 'author' : 'reader'));
    container = ProviderContainer(
      overrides: [
        authStateProvider.overrideWith((_) => auth),
        guestModeProvider.overrideWith((_) => guest),
        jwtProvider.overrideWith((_) async => 'synthetic'),
        secureDioProvider.overrideWithValue(api.client()),
        contentRecoveryStorageProvider.overrideWithValue(
          MemoryContentRecoveryStorage(),
        ),
        contributionFeedbackCandidateProvider.overrideWithValue(false),
      ],
    );
    addTearDown(container.dispose);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: InteractiveFeedCard(
                item: FeedItem(
                  id: 'post',
                  feedId: 'discovery',
                  author: 'Reporter',
                  authorId: 'author',
                  contentType: ContentType.text,
                  title: 'City news',
                  body: 'Public report',
                  publishedAt: DateTime.utc(2026),
                  sourceName: source == null ? null : 'Public record',
                  sourceUrl: source,
                ),
                feedExplanation: explanation,
                canEdit: onEdit != null,
                onEdit: onEdit,
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, Finder target) async {
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  Future<void> menu(WidgetTester tester, String label) async {
    await tap(tester, find.byTooltip('Post actions'));
    await tap(tester, find.text(label));
  }

  testWidgets('guest sees a sign-in prompt and sends no mutation', (
    tester,
  ) async {
    await mount(tester, guest: true);
    await tap(tester, find.text('Useful'));
    expect(
      find.text('Sign in to save, react, mute or report.'),
      findsOneWidget,
    );
    expect(api.writes, isEmpty);
  });

  testWidgets(
    'useful requires first-use consent and can be cleared and restored',
    (tester) async {
      await mount(tester);
      await tap(tester, find.text('Useful'));
      expect(api.writes, isEmpty);
      await tap(tester, find.text('Mark useful'));
      expect(api.writes.single.data, {'reactionType': 'insightful'});
      await tap(tester, find.text('Useful selected'));
      expect(api.writes.last.method, 'DELETE');
      await tap(tester, find.text('Useful'));
      expect(find.text('Useful selected'), findsOneWidget);
      expect(api.writes, hasLength(3));
      expect(
        api.writes.map((r) => r.headers['Idempotency-Key']).toSet(),
        hasLength(3),
      );
    },
  );

  testWidgets(
    'a rejected save unlocks retry, then the saved state can be removed',
    (tester) async {
      await mount(tester);
      api.writeError = 403;
      await tap(tester, find.byTooltip('Save post'));
      expect(find.textContaining('was not accepted'), findsOneWidget);
      expect(container.read(pendingFeedActionsProvider), isEmpty);
      api.writeError = null;
      await tap(tester, find.byTooltip('Save post'));
      expect(api.saved, isTrue);
      expect(api.writes.last.data, {'postId': 'post'});
      await tap(tester, find.byTooltip('Remove saved post'));
      expect(api.saved, isFalse);
      expect(find.byTooltip('Save post'), findsOneWidget);
    },
  );

  testWidgets(
    'an ambiguous write is reconciled by reading and never repeated',
    (tester) async {
      await mount(tester);
      api.writeError = 409;
      await tap(tester, find.byTooltip('Save post'));
      expect(find.textContaining('could not be confirmed'), findsOneWidget);
      expect(container.read(pendingFeedActionsProvider), {'post': 'bookmark'});
      api.failReads = true;
      await tap(tester, find.text('Check current state'));
      expect(find.textContaining('No change was retried'), findsOneWidget);
      api.failReads = false;
      await tap(tester, find.byTooltip('Saved state unavailable'));
      await tap(tester, find.text('Check current state'));
      expect(container.read(pendingFeedActionsProvider), isEmpty);
      expect(api.writes, hasLength(1));
      expect(find.byTooltip('Save post'), findsOneWidget);
    },
  );

  testWidgets('pending useful and mute changes use confirmed server state', (
    tester,
  ) async {
    await mount(tester);
    final pending = container.read(pendingFeedActionsProvider.notifier);
    api.useful = true;
    pending.state = {'post': 'useful'};
    await tester.pumpAndSettle();
    expect(find.textContaining('A previous change'), findsOneWidget);
    await tap(tester, find.text('Check current state'));
    expect(find.text('Useful selected'), findsOneWidget);
    for (final muted in [false, true]) {
      api.muted = muted;
      pending.state = {'post': 'mute'};
      await tester.pumpAndSettle();
      await tap(tester, find.text('Check current state'));
      expect(pending.state, isEmpty);
    }
    expect(api.writes, isEmpty);
    expect(api.reads.where((r) => r.path == '/mutes'), hasLength(2));
  });

  testWidgets(
    'reporting accuracy uses the selected reason and remains separate from muting',
    (tester) async {
      await mount(tester);
      await menu(tester, 'Negative feedback');
      await tap(tester, find.text('Concern about accuracy'));
      await tap(tester, find.text('Concern about accuracy'));
      await tap(tester, find.text('Suspected generated media').last);
      await tap(tester, find.text('Submit report'));
      expect(api.writes.single.data, {
        'contentType': 'post',
        'contentId': 'post',
        'reasonCode': 'synthetic_media',
      });
      expect(find.text('Report submitted for review.'), findsOneWidget);
      await menu(tester, 'Mute account');
      await tap(tester, find.text('Mute account'));
      expect(api.writes.last.data, {'userId': 'author'});
      expect(api.muted, isTrue);
    },
  );

  testWidgets('unconfirmed reports offer review and cannot be resent', (
    tester,
  ) async {
    await mount(tester);
    api.writeError = 503;
    await menu(tester, 'Report');
    await tap(tester, find.text('Submit report'));
    expect(
      find.textContaining('will not be retried automatically'),
      findsOneWidget,
    );
    await tap(tester, find.text('Review account activity'));
    expect(find.text('Activity & Audit Log'), findsOneWidget);
    expect(api.writes, hasLength(1));
  });

  testWidgets('disagreement links to comments, emotions explain their limits', (
    tester,
  ) async {
    await mount(tester);
    await menu(tester, 'Negative feedback');
    await tap(tester, find.text('I’m reacting to what happened'));
    expect(find.text('Reacting to the story'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    await menu(tester, 'Story emotions — unavailable');
    await tap(tester, find.byTooltip('Close'));
    await menu(tester, 'Negative feedback');
    await tap(tester, find.text('I disagree with the argument'));
    expect(find.byType(CommentThreadScreen), findsOneWidget);
    expect(api.writes, isEmpty);
  });

  testWidgets(
    'source, receipt and feed explanation are inspectable without writes',
    (tester) async {
      await mount(tester, explanation: 'You chose local news.');
      await menu(tester, 'Sources');
      expect(find.text('No source link provided.'), findsOneWidget);
      await tap(tester, find.byTooltip('Close'));
      await menu(tester, 'Post details');
      expect(find.text('Post Receipt'), findsOneWidget);
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();
      await menu(tester, 'Why shown');
      expect(find.text('You chose local news.'), findsOneWidget);
      await auth.signOut();
      await tester.pumpAndSettle();
      expect(find.text('You chose local news.'), findsNothing);
      expect(api.writes, isEmpty);
    },
  );

  testWidgets(
    'only the public post URL is copied and copy errors are visible',
    (tester) async {
      String? link;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'Clipboard.setData') {
            if (link != null) throw PlatformException(code: 'unavailable');
            link = (call.arguments as Map)['text'] as String;
          }
          return null;
        },
      );
      await mount(tester);
      await menu(tester, 'Share post link');
      expect(link, 'https://app.lythaus.co/post/post');
      expect(find.text('Post link copied.'), findsOneWidget);
      await tester.pump(const Duration(seconds: 6));
      await tester.pumpAndSettle();
      await menu(tester, 'Share post link');
      expect(find.text('Couldn’t copy the link. Try again.'), findsOneWidget);
    },
  );

  testWidgets('owners have edit access and cannot endorse or mute themselves', (
    tester,
  ) async {
    const launcher = MethodChannel('plugins.flutter.io/url_launcher');
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      launcher,
      (call) async => false,
    );
    var edited = false;
    await mount(
      tester,
      own: true,
      onEdit: () => edited = true,
      source: 'https://example.invalid/source',
    );
    await tap(tester, find.text('Useful'));
    expect(find.text('Mark useful'), findsNothing);
    await tap(tester, find.byTooltip('Post actions'));
    expect(find.text('Mute account'), findsNothing);
    await tap(tester, find.text('Edit post'));
    expect(edited, isTrue);
    await menu(tester, 'Sources');
    expect(find.text('Open source'), findsOneWidget);
    await tap(tester, find.text('Open source'));
    await tap(tester, find.byTooltip('Close'));
    expect(find.text('Couldn’t open the source.'), findsOneWidget);
    expect(api.writes, isEmpty);
  });
}
