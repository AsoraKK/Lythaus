import 'package:lythaus/features/feed/application/post_insights_providers.dart';
import 'package:lythaus/features/moderation/domain/appeal.dart';
import 'package:lythaus/widgets/post_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/content_recovery_storage.dart';
import 'package:lythaus/features/feed/application/social_feed_providers.dart';
import 'package:lythaus/features/feed/domain/models.dart' as domain;
import 'package:lythaus/features/feed/presentation/comment_thread_screen.dart';
import '../helpers/content_recovery.dart';
import '../helpers/feed_session.dart';

class _DeniedLike extends PostNotifier {
  @override
  Future<domain.Post> build(String arg) async => domain.Post(
    id: arg,
    authorId: 'a1',
    authorUsername: 'Alice',
    text: 'Sample',
    createdAt: DateTime.utc(2026),
  );

  @override
  Future<void> toggleLike() async => throw StateError('Session expired');
}

Post _buildPost({
  required String id,
  required ModerationStatus status,
  String? appealStatus,
  DateTime? createdAt,
  List<String> mediaUrls = const [],
}) {
  return Post(
    id: id,
    title: 'Title',
    content: 'Post content',
    author: const Author(id: 'a1', displayName: 'Alice', reputationScore: 10),
    createdAt: createdAt ?? DateTime.now(),
    moderationStatus: status,
    appealStatus: appealStatus,
    mediaUrls: mediaUrls,
  );
}

void main() {
  test('author details support cached and API aliases and defaults', () {
    final fromApi = Author.fromJson({
      'authorId': 'a',
      'name': 'Ada',
      'reputation_score': 42,
      'avatarUrl': 'avatar',
    });
    expect(
      [
        fromApi.id,
        fromApi.displayName,
        fromApi.reputationScore,
        fromApi.avatarUrl,
      ],
      ['a', 'Ada', 42, 'avatar'],
    );
    final cached = Author.fromJson({
      'id': 'b',
      'displayName': 'Bo',
      'reputationScore': 7,
    });
    expect(
      [cached.id, cached.displayName, cached.reputationScore],
      ['b', 'Bo', 7],
    );
    final unknown = Author.fromJson({'id': 'c'});
    expect([unknown.displayName, unknown.reputationScore], ['Unknown', 0]);
  });

  for (final status in [
    ModerationStatus.hidden,
    ModerationStatus.appealUpheld,
  ]) {
    testWidgets(
      'an owner can inspect a $status decision and close it without an appeal',
      (tester) async {
        final post = _buildPost(id: 'p', status: status);
        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              postInsightsProvider(
                post.id,
              ).overrideWith((_) async => InsightsAccessDenied()),
            ],
            child: MaterialApp(
              home: Scaffold(
                body: SingleChildScrollView(
                  child: PostCard(post: post, isOwnPost: true),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('Appeal information'));
        await tester.pumpAndSettle();
        expect(find.byType(AlertDialog), findsOneWidget);
        expect(find.textContaining('blocked').last, findsOneWidget);
        await tester.tap(find.text('Close'));
        await tester.pumpAndSettle();
        expect(find.byType(AlertDialog), findsNothing);
        expect(find.text('Appeal information'), findsOneWidget);
      },
    );
  }

  testWidgets(
    'post actions surface a failed like, share only the link and open the correct discussion',
    (tester) async {
      final dio = Dio();
      final paths = <String>[];
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (request, handler) {
            paths.add(request.path);
            handler.resolve(
              Response<Map<String, dynamic>>(
                requestOptions: request,
                statusCode: 200,
                data: {'items': <Object>[]},
              ),
            );
          },
        ),
      );
      String? shared;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'Clipboard.setData') {
            shared = (call.arguments as Map)['text'] as String;
          }
          return null;
        },
      );
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            secureDioProvider.overrideWithValue(dio),
            authStateProvider.overrideWith(
              (_) => FeedTestAuth(feedTestUser('viewer')),
            ),
            jwtProvider.overrideWith((_) async => 'synthetic'),
            contentRecoveryStorageProvider.overrideWithValue(
              MemoryContentRecoveryStorage(),
            ),
            postProvider.overrideWith(_DeniedLike.new),
          ],
          child: MaterialApp(
            home: Scaffold(
              body: PostCard(
                post: _buildPost(id: 'p1', status: ModerationStatus.clean),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.favorite_border));
      await tester.pumpAndSettle();
      expect(find.textContaining('Could not like post'), findsOneWidget);
      await tester.tap(find.text('Share'));
      await tester.pumpAndSettle();
      expect(Uri.parse(shared!).path, '/post/p1');
      expect(Uri.parse(shared!).query, isEmpty);
      await tester.tap(find.byIcon(Icons.chat_bubble_outline));
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<CommentThreadScreen>(find.byType(CommentThreadScreen))
            .postId,
        'p1',
      );
      expect(paths, ['/api/posts/p1/comments']);
    },
  );
  testWidgets('shows moderation banner and time for an own reported post', (
    tester,
  ) async {
    final post = _buildPost(
      id: 'p1',
      status: ModerationStatus.flagged,
      createdAt: DateTime.now().subtract(const Duration(hours: 2)),
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          postInsightsProvider(
            post.id,
          ).overrideWith((ref) => Future.value(InsightsAccessDenied())),
        ],
        child: MaterialApp(
          home: Scaffold(body: PostCard(post: post, isOwnPost: true)),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('post has been reported'), findsOneWidget);
    expect(find.textContaining('h ago'), findsOneWidget);
    expect(find.text('Appeal information'), findsOneWidget);
    expect(find.text('Flagged'), findsOneWidget);
  });

  testWidgets('shows pending appeal message for hidden own post', (
    tester,
  ) async {
    final post = _buildPost(
      id: 'p2',
      status: ModerationStatus.hidden,
      appealStatus: 'pending',
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          postInsightsProvider(
            post.id,
          ).overrideWith((ref) => Future.value(InsightsAccessDenied())),
        ],
        child: MaterialApp(
          home: Scaffold(body: PostCard(post: post, isOwnPost: true)),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.textContaining('blocked pending an appeal outcome'),
      findsOneWidget,
    );
    expect(find.text('Appeal Pending'), findsOneWidget);
  });

  testWidgets('shows hidden placeholder for non-own hidden post', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: PostCard(
            post: Post(
              id: 'p3',
              title: 'Title',
              content: 'Hidden content',
              author: const Author(id: 'a1', displayName: 'Alice'),
              createdAt: DateTime(2024, 1, 1),
              moderationStatus: ModerationStatus.hidden,
            ),
            isOwnPost: false,
          ),
        ),
      ),
    );

    expect(find.text('Content Hidden'), findsOneWidget);
    expect(find.text('Hidden content'), findsNothing);
  });

  testWidgets('renders media gallery for multiple images', (tester) async {
    final post = _buildPost(
      id: 'p4',
      status: ModerationStatus.clean,
      mediaUrls: const [
        'https://example.com/a.jpg',
        'https://example.com/b.jpg',
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: PostCard(post: post)),
      ),
    );

    expect(find.byType(Image), findsNWidgets(2));
  });

  testWidgets('renders single media image preview', (tester) async {
    final post = _buildPost(
      id: 'p5',
      status: ModerationStatus.clean,
      mediaUrls: const ['https://example.com/a.jpg'],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: PostCard(post: post)),
      ),
    );

    expect(find.byType(Image), findsOneWidget);
  });

  testWidgets('shows resolved appeal banner without an appeal action', (
    tester,
  ) async {
    final post = _buildPost(id: 'p6', status: ModerationStatus.appealRestored);

    await tester.pumpWidget(
      ProviderScope(
        child: MaterialApp(
          home: Scaffold(body: PostCard(post: post, isOwnPost: true)),
        ),
      ),
    );

    expect(
      find.textContaining('appeal was resolved and your post was restored'),
      findsOneWidget,
    );
    expect(find.text('Appeal information'), findsNothing);
  });

  testWidgets('hides appeal action when appeal status is set', (tester) async {
    final post = _buildPost(
      id: 'p7',
      status: ModerationStatus.appealUpheld,
      appealStatus: 'pending',
    );

    await tester.pumpWidget(
      ProviderScope(
        child: MaterialApp(
          home: Scaffold(body: PostCard(post: post, isOwnPost: true)),
        ),
      ),
    );

    expect(
      find.textContaining('appeal was resolved and your post remains blocked'),
      findsOneWidget,
    );
    expect(find.text('Appeal information'), findsNothing);
  });

  testWidgets('formats time ago for days and minutes', (tester) async {
    final now = DateTime.now();
    final dayPost = _buildPost(
      id: 'p8',
      status: ModerationStatus.clean,
      createdAt: now.subtract(const Duration(days: 2)),
    );
    final minutePost = _buildPost(
      id: 'p9',
      status: ModerationStatus.clean,
      createdAt: now.subtract(const Duration(minutes: 5)),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListView(
            children: [
              PostCard(post: dayPost),
              PostCard(post: minutePost),
            ],
          ),
        ),
      ),
    );

    expect(find.text('2d ago'), findsOneWidget);
    expect(find.text('5m ago'), findsOneWidget);
  });

  testWidgets('dismisses moderation banner when close pressed', (tester) async {
    final post = _buildPost(id: 'p10', status: ModerationStatus.flagged);

    await tester.pumpWidget(
      ProviderScope(
        child: MaterialApp(
          home: Scaffold(body: PostCard(post: post, isOwnPost: true)),
        ),
      ),
    );

    expect(find.textContaining('post has been reported'), findsOneWidget);
    await tester.tap(find.byTooltip('Dismiss'));
    await tester.pumpAndSettle();

    expect(find.textContaining('post has been reported'), findsNothing);
  });
}
