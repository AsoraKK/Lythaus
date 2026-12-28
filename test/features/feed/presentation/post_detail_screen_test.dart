/// Widget tests for PostDetailScreen.
///
/// Verifies loading, error, and success render states.
library;

import 'package:lythaus/features/feed/application/content_recovery_storage.dart';
import '../../../helpers/content_recovery.dart';
import 'dart:async';
import 'package:flutter/services.dart';
import 'package:lythaus/features/auth/application/auth_service.dart';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:mocktail/mocktail.dart';

import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/domain/user.dart';
import 'package:lythaus/features/feed/application/post_creation_providers.dart';
import 'package:lythaus/features/feed/domain/models.dart' as domain;
import 'package:lythaus/features/feed/domain/post_repository.dart';
import 'package:lythaus/features/feed/presentation/post_detail_screen.dart';
import 'package:lythaus/features/profile/application/profile_providers.dart';
import 'package:lythaus/features/profile/domain/owner_profile.dart';
import 'package:lythaus/features/profile/domain/public_user.dart';

class _MockPostRepository extends Mock implements PostRepository {}

class _MockAuthService extends Mock implements AuthService {}

domain.Post _fakePost({
  String id = 'post-1',
  String text = 'Hello world',
  String authorId = 'author-1',
  String authorUsername = 'testuser',
  String? moderationState,
}) {
  return domain.Post(
    id: id,
    authorId: authorId,
    authorUsername: authorUsername,
    text: text,
    createdAt: DateTime(2024),
    likeCount: 0,
    dislikeCount: 0,
    commentCount: 0,
    trustStatus: 'clean',
    timeline: const domain.PostTrustTimeline(),
    isNews: false,
    userLiked: false,
    userDisliked: false,
    hasAppeal: false,
    proofSignalsProvided: false,
    verifiedContextBadgeEligible: false,
    featuredEligible: false,
    moderationState: moderationState,
  );
}

Widget _buildApp({required _MockPostRepository repo, String postId = 'p1'}) {
  return ProviderScope(
    overrides: [
      contentRecoveryStorageProvider.overrideWithValue(
        MemoryContentRecoveryStorage(),
      ),
      postRepositoryProvider.overrideWithValue(repo),
      jwtProvider.overrideWith((ref) async => 'test-token'),
    ],
    child: MaterialApp(home: PostDetailScreen(postId: postId)),
  );
}

User _viewer(String id) => User(
  id: id,
  email: 'member@example.test',
  role: UserRole.user,
  tier: UserTier.bronze,
  reputationScore: 0,
  createdAt: DateTime(2026),
  lastLoginAt: DateTime(2026),
);

void main() {
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
    registerFallbackValue(
      domain.Post(
        id: 'fallback',
        authorId: 'a',
        authorUsername: 'u',
        text: 't',
        createdAt: DateTime(2024),
        likeCount: 0,
        dislikeCount: 0,
        commentCount: 0,
        trustStatus: 'clean',
        timeline: const domain.PostTrustTimeline(),
        isNews: false,
        userLiked: false,
        userDisliked: false,
        hasAppeal: false,
        proofSignalsProvided: false,
        verifiedContextBadgeEligible: false,
        featuredEligible: false,
      ),
    );
  });

  late _MockPostRepository repo;

  setUp(() {
    repo = _MockPostRepository();
  });
  for (final remove in [true, false]) {
    testWidgets(
      'a token resolved after ${remove ? 'disposal' : 'an account change'} cannot start the old read',
      (tester) async {
        final authService = _MockAuthService();
        final firstToken = Completer<String?>();
        var current = firstToken.future;
        when(() => authService.getCurrentUser()).thenAnswer((_) async => null);
        when(() => authService.getJwtToken()).thenAnswer((_) => current);
        final requests = <String?>[];
        when(
          () => repo.getPost(
            postId: 'p1',
            token: any(named: 'token'),
          ),
        ).thenAnswer((invocation) async {
          requests.add(invocation.namedArguments[#token] as String?);
          return _fakePost(text: 'Current post');
        });
        final container = ProviderContainer(
          overrides: [
            contentRecoveryStorageProvider.overrideWithValue(
              MemoryContentRecoveryStorage(),
            ),
            enhancedAuthServiceProvider.overrideWithValue(authService),
            postRepositoryProvider.overrideWithValue(repo),
          ],
        );
        addTearDown(container.dispose);
        final auth = container.read(authStateProvider.notifier);
        auth.setUser(_viewer('first'));
        await tester.pumpWidget(
          UncontrolledProviderScope(
            container: container,
            child: const MaterialApp(home: PostDetailScreen(postId: 'p1')),
          ),
        );
        expect(requests, isEmpty);
        if (remove) {
          await tester.pumpWidget(const SizedBox.shrink());
        } else {
          current = Future.value('current');
          auth.setUser(_viewer('second'));
          await tester.pump();
        }
        firstToken.complete('old');
        await tester.pumpAndSettle();
        expect(requests, [if (!remove) 'current']);
        if (!remove) {
          expect(find.text('Current post'), findsOneWidget);
        }
      },
    );
  }

  testWidgets(
    'refresh and account changes reload the visible post and source',
    (tester) async {
      final service = _MockAuthService();
      var session = 'one';
      when(() => service.getCurrentUser()).thenAnswer((_) async => null);
      when(() => service.getJwtToken()).thenAnswer((_) async => session);
      final container = ProviderContainer(
        overrides: [
          contentRecoveryStorageProvider.overrideWithValue(
            MemoryContentRecoveryStorage(),
          ),
          enhancedAuthServiceProvider.overrideWithValue(service),
          postRepositoryProvider.overrideWithValue(repo),
        ],
      );
      addTearDown(container.dispose);
      final auth = container.read(authStateProvider.notifier);
      auth.setUser(_viewer('one'));
      final launches = <String>[];
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        const MethodChannel('plugins.flutter.io/url_launcher'),
        (call) async {
          launches.add((call.arguments as Map)['url'] as String);
          return false;
        },
      );
      var calls = 0;
      when(
        () => repo.getPost(
          postId: 'p1',
          token: any(named: 'token'),
        ),
      ).thenAnswer((invocation) async {
        calls++;
        final owner = invocation.namedArguments[#token];
        return domain.Post(
          id: 'p1',
          text: 'Snapshot $calls for $owner',
          authorId: 'author',
          authorUsername: 'Reporter',
          createdAt: DateTime.now().subtract(
            calls == 1 ? const Duration(hours: 2) : const Duration(minutes: 3),
          ),
          source: domain.NewsSource(
            type: 'news',
            name: 'Records',
            url: calls == 1
                ? 'https://records.example.invalid/doc'
                : 'https://private@records.example.invalid/doc',
          ),
        );
      });
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const MaterialApp(home: PostDetailScreen(postId: 'p1')),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('2h ago'), findsOneWidget);
      await tester.tap(find.text('Open source'));
      await tester.pumpAndSettle();
      expect(launches, ['https://records.example.invalid/doc']);
      expect(find.text('Couldn’t open the source.'), findsOneWidget);
      await tester
          .widget<RefreshIndicator>(find.byType(RefreshIndicator))
          .onRefresh();
      await tester.pumpAndSettle();
      expect(find.text('Snapshot 2 for one'), findsOneWidget);
      expect(find.text('3m ago'), findsOneWidget);
      expect(find.text('Open source'), findsNothing);
      session = 'two';
      auth.setUser(_viewer('two'));
      await tester.pumpAndSettle();
      expect(find.text('Snapshot 2 for one'), findsNothing);
      expect(find.text('Snapshot 3 for two'), findsOneWidget);
    },
  );

  // ── AppBar ─────────────────────────────────────────────────────────────────
  group('AppBar', () {
    testWidgets('shows "Post" title', (tester) async {
      final completer = Completer<domain.Post>();
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer((_) => completer.future);

      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pump();

      expect(find.text('Post'), findsOneWidget);
      completer.complete(_fakePost());
    });
  });

  // ── Loading state ──────────────────────────────────────────────────────────
  group('Loading state', () {
    testWidgets('shows CircularProgressIndicator while fetching', (
      tester,
    ) async {
      final completer = Completer<domain.Post>();
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer((_) => completer.future);

      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pump();

      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      completer.complete(_fakePost());
    });
  });

  // ── Error state ────────────────────────────────────────────────────────────
  group('Error state', () {
    testWidgets('shows error UI with retry button when load fails', (
      tester,
    ) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenThrow(Exception('network error'));

      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();

      expect(find.text('Retry'), findsOneWidget);
    });

    testWidgets('retry button re-fetches post', (tester) async {
      var callCount = 0;
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer((_) async {
        callCount++;
        if (callCount == 1) throw Exception('network error');
        return _fakePost();
      });

      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();

      expect(find.text('Retry'), findsOneWidget);
      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();

      expect(find.text('Hello world'), findsOneWidget);
      expect(callCount, 2);
    });
  });

  // ── Success state ──────────────────────────────────────────────────────────
  group('Success state', () {
    testWidgets('shows article title, dates and a safe source link', (
      tester,
    ) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async => domain.Post(
          id: 'article-1',
          authorId: 'author-1',
          authorUsername: 'Synthetic author',
          title: 'A synthetic article',
          text: 'A readable first paragraph.\n\nA second paragraph.',
          createdAt: DateTime.utc(2026, 1, 1),
          publishedAt: DateTime.utc(2026, 1, 3),
          updatedAt: DateTime.utc(2026, 1, 4),
          source: const domain.NewsSource(
            type: 'curated',
            name: 'Synthetic source',
            url: 'https://example.invalid/report',
          ),
        ),
      );
      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();

      expect(find.text('A synthetic article'), findsOneWidget);
      final localizations = MaterialLocalizations.of(
        tester.element(find.text('A synthetic article')),
      );
      expect(
        find.text(
          'Published ${localizations.formatMediumDate(DateTime.utc(2026, 1, 3).toLocal())}',
        ),
        findsOneWidget,
      );
      expect(find.textContaining('Updated'), findsOneWidget);
      expect(find.text('Source: Synthetic source'), findsOneWidget);
      expect(find.text('Open source'), findsOneWidget);
      expect(
        find.text('A readable first paragraph.\n\nA second paragraph.'),
        findsOneWidget,
      );
    });

    testWidgets('under-review content without publication time says Created', (
      tester,
    ) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async => domain.Post(
          id: 'pending-article',
          authorId: 'author-1',
          authorUsername: 'Synthetic author',
          title: 'Synthetic unpublished article',
          text: 'Awaiting checks.',
          createdAt: DateTime.utc(2026, 1, 1),
          moderationState: 'under_review',
        ),
      );
      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();
      expect(find.textContaining('Created'), findsOneWidget);
      expect(find.textContaining('Published'), findsNothing);
      expect(
        find.text('Under review. Publication checks are pending.'),
        findsOneWidget,
      );
    });

    testWidgets('omits unknown creation and publication dates', (tester) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async => domain.Post.fromJson({
          'id': 'missing-date',
          'authorId': 'author-1',
          'authorUsername': 'Synthetic author',
          'title': 'Synthetic article with no date',
          'text': 'No date supplied.',
        }),
      );
      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();
      expect(find.textContaining('Created'), findsNothing);
      expect(find.textContaining('Published'), findsNothing);
    });

    testWidgets('does not offer an unsafe source URL as a link', (
      tester,
    ) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async => domain.Post(
          id: 'article-2',
          authorId: 'author-1',
          authorUsername: 'Synthetic author',
          title: 'An article',
          text: 'Text',
          createdAt: DateTime.utc(2026, 1, 1),
          source: const domain.NewsSource(
            type: 'curated',
            name: 'Synthetic source',
            url: 'javascript:alert(1)',
          ),
        ),
      );
      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();
      expect(find.text('Source: Synthetic source'), findsOneWidget);
      expect(find.text('Open source'), findsNothing);
    });

    testWidgets('article remains readable with large text on mobile', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(const Size(320, 960));
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(() => tester.binding.setSurfaceSize(null));
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async => domain.Post(
          id: 'article-3',
          authorId: 'author-1',
          authorUsername: 'Synthetic author',
          title: 'A title that wraps onto several lines on a small screen',
          text: 'A synthetic paragraph to read.',
          createdAt: DateTime.utc(2026, 1, 1),
          source: const domain.NewsSource(
            type: 'curated',
            name: 'Synthetic source',
            url: 'https://example.invalid/report',
          ),
        ),
      );
      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('Open source'),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.ensureVisible(find.text('Open source'));
      await tester.pumpAndSettle();
      expect(
        find.widgetWithText(TextButton, 'Open source').hitTestable(),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('renders post text when loaded', (tester) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer((_) async => _fakePost(text: 'Post body content'));

      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();

      expect(find.text('Post body content'), findsOneWidget);
    });

    testWidgets('renders single-image media', (tester) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async => domain.Post(
          id: 'post-appeal',
          authorId: 'author-1',
          authorUsername: 'testuser',
          text: 'Post with appeal',
          createdAt: DateTime(2024),
          likeCount: 0,
          dislikeCount: 0,
          commentCount: 3,
          mediaUrls: const ['https://example.com/one.png'],
          trustStatus: 'clean',
          timeline: const domain.PostTrustTimeline(),
          isNews: false,
          userLiked: false,
          userDisliked: false,
          hasAppeal: true,
          proofSignalsProvided: false,
          verifiedContextBadgeEligible: false,
          featuredEligible: false,
        ),
      );

      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();

      expect(find.byType(Image), findsOneWidget);
    });

    testWidgets('shows RefreshIndicator', (tester) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer((_) async => _fakePost());

      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();

      expect(find.byType(RefreshIndicator), findsOneWidget);
    });

    testWidgets('shows author username in post header', (tester) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer((_) async => _fakePost());

      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();

      expect(find.textContaining('testuser'), findsOneWidget);
      expect(find.byTooltip('View testuser profile'), findsOneWidget);
    });

    testWidgets('uses safe owner label without reading a private profile', (
      tester,
    ) async {
      const authorId = '01a044e4-3860-7f76-b819-5be99e0000f6';
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async => _fakePost(
          authorId: authorId,
          authorUsername: authorId,
          moderationState: 'under_review',
        ),
      );
      var ownerProfileReads = 0;
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            contentRecoveryStorageProvider.overrideWithValue(
              MemoryContentRecoveryStorage(),
            ),
            postRepositoryProvider.overrideWithValue(repo),
            currentUserProvider.overrideWithValue(_viewer(authorId)),
            jwtProvider.overrideWith((ref) async => 'test-token'),
            ownerProfileProvider.overrideWith((ref) async {
              ownerProfileReads += 1;
              return const OwnerProfile(
                user: PublicUser(
                  id: 'owner-1',
                  displayName: 'Kyle Private',
                  handle: '@kyle',
                  tier: 'free',
                ),
                moderationState: 'under_review',
                publicVisibility: false,
              );
            }),
          ],
          child: const MaterialApp(home: PostDetailScreen(postId: 'p1')),
        ),
      );
      await tester.pumpAndSettle();

      expect(ownerProfileReads, 0);
      expect(find.text('Lythaus member'), findsOneWidget);
      expect(find.text(authorId), findsNothing);
    });

    testWidgets('does not read private owner profile for other viewers', (
      tester,
    ) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async =>
            _fakePost(authorId: 'owner-1', authorUsername: 'Lythaus member'),
      );
      var ownerProfileReads = 0;
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            contentRecoveryStorageProvider.overrideWithValue(
              MemoryContentRecoveryStorage(),
            ),
            postRepositoryProvider.overrideWithValue(repo),
            currentUserProvider.overrideWithValue(_viewer('viewer-1')),
            jwtProvider.overrideWith((ref) async => 'test-token'),
            ownerProfileProvider.overrideWith((ref) async {
              ownerProfileReads += 1;
              return const OwnerProfile(
                user: PublicUser(
                  id: 'owner-1',
                  displayName: 'Private owner name',
                  tier: 'free',
                ),
                moderationState: 'under_review',
                publicVisibility: false,
              );
            }),
          ],
          child: const MaterialApp(home: PostDetailScreen(postId: 'p1')),
        ),
      );
      await tester.pumpAndSettle();

      expect(ownerProfileReads, 0);
      expect(find.text('Lythaus member'), findsOneWidget);
      expect(find.text('Private owner name'), findsNothing);
    });

    testWidgets('pending posts do not invite unavailable replies', (
      tester,
    ) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer((_) async => _fakePost(moderationState: 'under_review'));

      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();

      expect(
        find.text('Comments are unavailable while this post is under review.'),
        findsOneWidget,
      );
      expect(find.text('Comments (0)'), findsNothing);
    });

    testWidgets('post detail author link opens the existing profile route', (
      tester,
    ) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer((_) async => _fakePost());
      final router = GoRouter(
        initialLocation: '/post',
        routes: [
          GoRoute(
            path: '/post',
            builder: (context, state) => const PostDetailScreen(postId: 'p1'),
          ),
          GoRoute(
            name: 'profile',
            path: '/user/:userId',
            builder: (context, state) => Scaffold(
              body: Text('profile:${state.pathParameters['userId']}'),
            ),
          ),
        ],
      );
      addTearDown(router.dispose);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            contentRecoveryStorageProvider.overrideWithValue(
              MemoryContentRecoveryStorage(),
            ),
            postRepositoryProvider.overrideWithValue(repo),
            jwtProvider.overrideWith((ref) async => 'test-token'),
          ],
          child: MaterialApp.router(routerConfig: router),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('View testuser profile'));
      await tester.pumpAndSettle();

      expect(find.text('profile:author-1'), findsOneWidget);
    });

    testWidgets('renders horizontal media strip for multiple URLs', (
      tester,
    ) async {
      when(
        () => repo.getPost(
          postId: any(named: 'postId'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async => domain.Post(
          id: 'post-gallery',
          authorId: 'author-1',
          authorUsername: 'testuser',
          text: 'Gallery',
          createdAt: DateTime(2024),
          likeCount: 0,
          dislikeCount: 0,
          commentCount: 0,
          mediaUrls: const [
            'https://example.com/a.png',
            'https://example.com/b.png',
          ],
          trustStatus: 'clean',
          timeline: const domain.PostTrustTimeline(),
          isNews: false,
          userLiked: false,
          userDisliked: false,
          hasAppeal: false,
          proofSignalsProvided: false,
          verifiedContextBadgeEligible: false,
          featuredEligible: false,
        ),
      );

      await tester.pumpWidget(_buildApp(repo: repo));
      await tester.pumpAndSettle();

      expect(find.byType(ListView), findsWidgets);
      expect(find.byType(Image), findsNWidgets(2));
    });
  });
}
