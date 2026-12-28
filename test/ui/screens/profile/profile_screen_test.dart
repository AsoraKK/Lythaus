/// Widget tests for ProfileScreen.
library;

import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'package:lythaus/design_system/index.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/fellowship/fellowship_screen.dart';
import 'package:lythaus/ui/screens/profile/reputation_ledger_screen.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/domain/user.dart';
import 'package:lythaus/features/profile/application/owner_posts.dart';
import 'package:lythaus/features/profile/application/owner_comments.dart';
import 'package:lythaus/features/profile/domain/owner_comment.dart';
import 'package:lythaus/features/profile/application/profile_providers.dart';
import 'package:lythaus/features/profile/domain/owner_post.dart';
import 'package:lythaus/features/profile/domain/public_user.dart';
import 'package:lythaus/features/profile/domain/owner_profile.dart';
import 'package:lythaus/state/models/reputation.dart';
import 'package:lythaus/state/providers/reputation_providers.dart';
import 'package:lythaus/ui/screens/profile/profile_screen.dart';
import '../../../golden_test_utils.dart';

const _fakeUser = PublicUser(
  id: 'user-1',
  displayName: 'Jane Doe',
  handle: '@janedoe',
  tier: 'silver',
);

const _ownerVisibleUser = PublicUser(
  id: 'user-1',
  displayName: 'Jane Doe',
  handle: '@janedoe',
  tier: 'gold',
  journalistVerified: true,
  badges: ['Trusted', 'Editor'],
  trustPassportVisibility: 'public_expanded',
  reputationScore: 321,
);

const _otherUser = PublicUser(
  id: 'user-2',
  displayName: 'Private Person',
  handle: '@private',
  tier: 'bronze',
  reputationScore: 12,
);

const _fakeReputationState = ReputationState(
  userId: 'user-1',
  level: 2,
  levelName: 'Trusted contributor',
  reputationStatus: 'active',
  reputationBand: 'Constructive participation',
  policyVersion: 'reputation-policy-v1',
  pillars: <String, String>{
    'constructiveParticipation': 'strong',
    'accountability': 'strong',
    'governance': 'developing',
  },
  promotionBlockers: <String>[],
);

final _fakeAuthUser = User(
  id: 'user-1',
  email: 'jane@example.com',
  role: UserRole.user,
  tier: UserTier.silver,
  reputationScore: 100,
  createdAt: DateTime.utc(2024),
  lastLoginAt: DateTime.utc(2024),
);

final _fakeAdminUser = _fakeAuthUser.copyWith(role: UserRole.admin);

class _FakeOwnerPostsService extends OwnerPostsService {
  _FakeOwnerPostsService({OwnerPostsPage? page, this.failuresRemaining = 0})
    : page = page ?? const OwnerPostsPage(items: [], nextCursor: null),
      super(Dio());

  final OwnerPostsPage page;
  int failuresRemaining;
  int requests = 0;

  @override
  Future<OwnerPostsPage> getPage({
    required String accessToken,
    String? cursor,
    CancelToken? cancelToken,
  }) async {
    requests++;
    if (failuresRemaining > 0) {
      failuresRemaining--;
      throw StateError('Synthetic timeline failure');
    }
    return page;
  }
}

class _FakeOwnerCommentsService extends OwnerCommentsService {
  _FakeOwnerCommentsService() : super(Dio());

  @override
  Future<OwnerCommentsPage> getPage({
    required String accessToken,
    String? cursor,
    CancelToken? cancelToken,
  }) async => const OwnerCommentsPage(items: [], nextCursor: null);
}

class _PendingOwnerPostsService extends _FakeOwnerPostsService {
  final pending = <Completer<OwnerPostsPage>>[];
  final cancelTokens = <CancelToken?>[];

  @override
  Future<OwnerPostsPage> getPage({
    required String accessToken,
    String? cursor,
    CancelToken? cancelToken,
  }) {
    requests++;
    cancelTokens.add(cancelToken);
    final response = Completer<OwnerPostsPage>();
    pending.add(response);
    return response.future;
  }
}

class _CountingNavigatorObserver extends NavigatorObserver {
  int pushCount = 0;

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    pushCount++;
    super.didPush(route, previousRoute);
  }
}

OwnerPost _post({
  required String id,
  required String body,
  String moderationState = 'allowed',
  String visibility = 'public',
  DateTime? publishedAt,
}) => OwnerPost(
  id: id,
  authorId: 'user-1',
  body: body,
  declaredCreationMode: 'human',
  moderationState: moderationState,
  visibility: visibility,
  publishedAt: publishedAt,
  createdAt: DateTime.utc(2026, 10, 5),
  updatedAt: DateTime.utc(2026, 10, 5),
);

Widget _buildApp({List<Override> overrides = const []}) {
  return ProviderScope(
    overrides: [
      ownerCommentsServiceProvider.overrideWithValue(
        _FakeOwnerCommentsService(),
      ),
      ...overrides,
    ],
    child: const MaterialApp(home: ProfileScreen()),
  );
}

Future<void> _pumpProfileAtViewport(
  WidgetTester tester, {
  required Size physicalSize,
  double textScale = 1,
  ThemeData? theme,
  List<NavigatorObserver> observers = const [],
}) async {
  tester.view.physicalSize = physicalSize;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        currentUserProvider.overrideWithValue(_fakeAuthUser),
        ownerCommentsServiceProvider.overrideWithValue(
          _FakeOwnerCommentsService(),
        ),
        ownerPostsServiceProvider.overrideWithValue(_FakeOwnerPostsService()),
        ownerProfileProvider.overrideWith(
          (ref) async => _ownerProfile(_fakeUser),
        ),
        jwtProvider.overrideWith((ref) async => 'tok'),
        reputationProvider.overrideWith((ref) async => _fakeReputationState),
      ],
      child: MaterialApp(
        theme: theme,
        navigatorObservers: observers,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(textScale)),
          child: child!,
        ),
        home: const ProfileScreen(),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

OwnerProfile _ownerProfile(PublicUser user) => OwnerProfile(
  user: user,
  moderationState: 'allowed',
  publicVisibility: true,
);

Future<void> _scrollTo(WidgetTester tester, Finder target) async {
  await tester.scrollUntilVisible(
    target,
    280,
    scrollable: find
        .descendant(
          of: find.byType(ListView).first,
          matching: find.byType(Scrollable),
        )
        .first,
  );
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(loadFontsForGoldenTests);
  testWidgets(
    'profile follow status retries and failed unfollows reconcile against the server',
    (tester) async {
      var reads = 0, attempts = 0;
      final dio = Dio();
      addTearDown(dio.close);
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (request, handler) {
            if (request.method == 'GET' && ++reads == 1 ||
                request.method == 'DELETE' && ++attempts == 1) {
              handler.reject(DioException(requestOptions: request));
              return;
            }
            handler.resolve(
              Response<Map<String, dynamic>>(
                requestOptions: request,
                data: request.method == 'DELETE'
                    ? {'following': 'user-2', 'removed': true}
                    : {'following': attempts < 2, 'followedBy': true},
              ),
            );
          },
        ),
      );
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            publicUserProvider(
              'user-2',
            ).overrideWith((ref) async => _otherUser),
            secureDioProvider.overrideWithValue(dio),
            jwtProvider.overrideWith((ref) async => 'test-only'),
          ],
          child: const MaterialApp(home: ProfileScreen(userId: 'user-2')),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Unable to load follow status.'), findsOneWidget);
      await tester.tap(find.text('Retry follow status'));
      await tester.pumpAndSettle();
      expect(find.text('Follows you'), findsOneWidget);
      await tester.tap(find.text('Following'));
      await tester.pumpAndSettle();
      expect(
        find.text('Follow action failed. Refresh and try again.'),
        findsOneWidget,
      );
      expect(find.text('Following'), findsOneWidget);
      await tester.tap(find.text('Following'));
      await tester.pumpAndSettle();
      expect(find.text('Follow'), findsOneWidget);
      expect(attempts, 2);
    },
  );
  testWidgets(
    'profile recognises Fellow badges and routes owners to private tools',
    (tester) async {
      final dio = Dio();
      addTearDown(dio.close);
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (r, h) => h.reject(DioException(requestOptions: r)),
        ),
      );
      var reads = 0;
      await tester.binding.setSurfaceSize(const Size(850, 1700));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        _buildApp(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(
                const PublicUser(
                  id: 'user-1',
                  displayName: 'Author',
                  tier: 'gold',
                  badges: ['Lythaus Fellow · Arts'],
                ),
              ),
            ),
            jwtProvider.overrideWith((ref) async => 'test-only'),
            secureDioProvider.overrideWithValue(dio),
            reputationProvider.overrideWith((ref) async {
              if (++reads == 1) throw StateError('offline');
              return _fakeReputationState;
            }),
          ],
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Lythaus Fellow · Arts'), findsOneWidget);
      await tester.tap(find.text('Retry reputation'));
      await tester.pumpAndSettle();
      expect(reads, 2);
      await tester.tap(find.text('Activity & Audit Log'));
      await tester.pumpAndSettle();
      expect(find.byType(ReputationLedgerScreen), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.text('The Fellowship'));
      await tester.pumpAndSettle();
      expect(find.byType(FellowshipScreen), findsOneWidget);
    },
  );

  testWidgets(
    'overview previews owner posts and preserves their privacy state',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 1200));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final service = _FakeOwnerPostsService(
        page: OwnerPostsPage(
          items: [
            _post(
              id: 'one',
              body: 'First contribution',
              publishedAt: DateTime.utc(2026),
            ),
            _post(
              id: 'two',
              body: 'Private draft',
              moderationState: 'under_review',
            ),
            _post(
              id: 'three',
              body: 'Third contribution',
              publishedAt: DateTime.utc(2026),
            ),
          ],
          nextCursor: 'next',
        ),
      );
      await tester.pumpWidget(
        _buildApp(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_fakeUser),
            ),
            ownerPostsServiceProvider.overrideWithValue(service),
            jwtProvider.overrideWith((ref) async => 'synthetic-token'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Your recent posts'), findsOneWidget);
      expect(find.text('First contribution'), findsOneWidget);
      expect(find.text('Private draft'), findsOneWidget);
      expect(
        find.text('Only you can see this while it is under review.'),
        findsOneWidget,
      );
      expect(find.text('Third contribution'), findsNothing);
      expect(service.requests, 1);
      await tester.tap(find.widgetWithText(Tab, 'Posts'));
      await tester.pumpAndSettle();
      expect(find.text('Third contribution'), findsOneWidget);
      expect(service.requests, 1);
    },
  );

  for (final state in ['under_review', 'blocked', 'allowed', 'unknown']) {
    testWidgets('owner $state notice belongs to profile above Settings', (
      tester,
    ) async {
      const user = PublicUser(
        id: 'user-1',
        displayName: 'Jane Doe',
        tier: 'silver',
        bio: 'My bio',
      );
      final owner = OwnerProfile(
        user: user,
        moderationState: state,
        publicVisibility: false,
      );
      await tester.binding.setSurfaceSize(const Size(430, 1200));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        _buildApp(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerProfileProvider.overrideWith((ref) async => owner),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text(owner.statusMessage), findsOneWidget);
      expect(
        tester.getTopLeft(find.text('Profile visibility & review')).dy,
        greaterThan(tester.getTopLeft(find.text('My bio')).dy),
      );
      expect(
        tester.getTopLeft(find.text('Your recent posts')).dy,
        lessThan(
          tester.getTopLeft(find.text('Profile visibility & review')).dy,
        ),
      );
      expect(
        tester.getTopLeft(find.text(owner.statusMessage)).dy,
        lessThan(tester.getTopLeft(find.text('Settings')).dy),
      );
      expect(tester.takeException(), isNull);
    });
  }

  // ── No user signed in ──────────────────────────────────────────────────────
  group('No signed-in user', () {
    testWidgets('shows sign-in prompt when no userId and no current user', (
      tester,
    ) async {
      await tester.pumpWidget(
        _buildApp(overrides: [currentUserProvider.overrideWithValue(null)]),
      );
      await tester.pump();

      expect(
        find.text('Sign in to view your profile details.'),
        findsOneWidget,
      );
    });

    testWidgets('shows Profile AppBar when no user', (tester) async {
      await tester.pumpWidget(
        _buildApp(overrides: [currentUserProvider.overrideWithValue(null)]),
      );
      await tester.pump();

      expect(find.text('Profile'), findsOneWidget);
    });
  });

  // ── Loading state ──────────────────────────────────────────────────────────
  group('Loading state', () {
    testWidgets('shows CircularProgressIndicator while profile loads', (
      tester,
    ) async {
      final completer = Completer<PublicUser>();
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            ownerProfileProvider.overrideWith(
              (ref) => completer.future.then(_ownerProfile),
            ),
            jwtProvider.overrideWith((ref) async => 'tok'),
          ],
          child: const MaterialApp(home: ProfileScreen()),
        ),
      );
      await tester.pump();

      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      completer.complete(_fakeUser);
    });
  });

  // ── Error state ────────────────────────────────────────────────────────────
  group('Error state', () {
    testWidgets('shows error message when profile load fails', (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            ownerProfileProvider.overrideWith(
              (ref) async => throw Exception('Network failure'),
            ),
            jwtProvider.overrideWith((ref) async => 'tok'),
          ],
          child: const MaterialApp(home: ProfileScreen()),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('Unable to load profile'), findsOneWidget);
    });
  });

  // ── Success state ──────────────────────────────────────────────────────────
  group('Success state', () {
    testWidgets('shows displayName in AppBar', (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_fakeUser),
            ),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
          child: const MaterialApp(home: ProfileScreen()),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Jane Doe'), findsAtLeastNWidgets(1));
    });

    testWidgets('shows handle label', (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_fakeUser),
            ),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
          child: const MaterialApp(home: ProfileScreen()),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('@janedoe'), findsOneWidget);
    });

    testWidgets('keeps identity readable when narrow', (tester) async {
      await _pumpProfileAtViewport(tester, physicalSize: const Size(195, 422));

      expect(find.text('Profile'), findsOneWidget);
      expect(find.text('Jane Doe'), findsOneWidget);
      await _scrollTo(tester, find.text('Subscription: silver'));
      expect(find.text('Subscription: silver'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('keeps identity readable at 195 px with large text', (
      tester,
    ) async {
      await _pumpProfileAtViewport(
        tester,
        physicalSize: const Size(195, 422),
        textScale: 2,
      );

      expect(
        find.descendant(
          of: find.byType(ListView).first,
          matching: find.text('Jane Doe'),
        ),
        findsOneWidget,
      );
      await _scrollTo(tester, find.text('Subscription: silver'));
      expect(find.text('Subscription: silver'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('profile toolbar fits 195 logical px with 2x text', (
      tester,
    ) async {
      await _pumpProfileAtViewport(
        tester,
        physicalSize: const Size(195, 422),
        textScale: 2,
        theme: LythausTheme.light(),
      );

      expect(find.text('Profile'), findsOneWidget);
      expect(find.byTooltip('Profile actions'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await expectLater(
        find.byType(AppBar).first,
        matchesGoldenFile('goldens/profile_app_bar_195_2x_text.png'),
      );
    });

    testWidgets('compact toolbar exposes Settings before Refresh', (
      tester,
    ) async {
      await _pumpProfileAtViewport(
        tester,
        physicalSize: const Size(195, 422),
        textScale: 2,
      );

      expect(find.byTooltip('Profile actions'), findsOneWidget);
      await tester.tap(find.byTooltip('Profile actions'));
      await tester.pumpAndSettle();

      final openSettings = find.text('Open settings');
      final refreshProfile = find.text('Refresh profile');
      expect(openSettings, findsOneWidget);
      expect(refreshProfile, findsOneWidget);
      expect(
        tester.getTopLeft(openSettings).dy,
        lessThan(tester.getTopLeft(refreshProfile).dy),
      );

      await tester.tap(openSettings);
      await tester.pumpAndSettle();
      expect(find.text('Account'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('fallback settings ignores repeated activation and backs out', (
      tester,
    ) async {
      final observer = _CountingNavigatorObserver();
      await _pumpProfileAtViewport(
        tester,
        physicalSize: const Size(390, 844),
        observers: [observer],
      );

      final settingsButton = find.ancestor(
        of: find.byTooltip('Open settings'),
        matching: find.byType(IconButton),
      );
      final openSettings = tester.widget<IconButton>(settingsButton).onPressed!;
      openSettings();
      openSettings();
      await tester.pumpAndSettle();

      expect(observer.pushCount, 2, reason: 'home plus one settings push');
      expect(find.text('Account'), findsOneWidget);

      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.byTooltip('Open settings'), findsOneWidget);
      expect(find.text('Account'), findsNothing);

      tester.widget<IconButton>(settingsButton).onPressed!();
      await tester.pumpAndSettle();
      expect(observer.pushCount, 3, reason: 'guard clears after Back');
      expect(find.text('Account'), findsOneWidget);
    });

    testWidgets('GoRouter settings navigation preserves profile query', (
      tester,
    ) async {
      Uri? settingsUri;
      final router = GoRouter(
        initialLocation: '/?tab=profile&source=home-feed',
        routes: [
          GoRoute(path: '/', builder: (_, _) => const ProfileScreen()),
          GoRoute(
            path: '/settings',
            builder: (_, state) {
              settingsUri = state.uri;
              return const Scaffold(body: Text('Settings destination'));
            },
          ),
        ],
      );
      addTearDown(router.dispose);
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_fakeUser),
            ),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
          child: MaterialApp.router(routerConfig: router),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byTooltip('Open settings'));
      await tester.pumpAndSettle();

      expect(settingsUri?.path, '/settings');
      expect(settingsUri?.queryParameters, {
        'tab': 'profile',
        'source': 'home-feed',
      });
    });

    testWidgets('owner settings stay available on every profile tab', (
      tester,
    ) async {
      await _pumpProfileAtViewport(tester, physicalSize: const Size(390, 844));

      expect(tester.takeException(), isNull, reason: 'initial profile render');
      expect(find.byTooltip('Open settings'), findsOneWidget);
      for (final tab in ['Posts', 'Comments']) {
        await tester.tap(find.widgetWithText(Tab, tab));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull, reason: '$tab tab render');
        expect(find.byTooltip('Open settings'), findsOneWidget);
      }
    });

    testWidgets('shows honest published and pending posts with pagination', (
      tester,
    ) async {
      final service = _FakeOwnerPostsService(
        page: OwnerPostsPage(
          items: [
            _post(
              id: 'post-1',
              body: 'A published synthetic post',
              publishedAt: DateTime.utc(2026, 10, 5),
            ),
            _post(
              id: 'post-2',
              body: 'A private post under review',
              moderationState: 'under_review',
              visibility: 'private',
            ),
            _post(
              id: 'post-3',
              body: 'An approved follower post awaiting publication',
              visibility: 'followers',
            ),
          ],
          nextCursor: 'next-page',
        ),
      );
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_fakeUser),
            ),
            ownerPostsServiceProvider.overrideWithValue(service),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
          child: const MaterialApp(home: ProfileScreen()),
        ),
      );
      await tester.pumpAndSettle();

      await _scrollTo(
        tester,
        find.textContaining('A short bio can add context'),
      );
      expect(
        find.textContaining('A short bio can add context'),
        findsOneWidget,
      );
      await tester.tap(find.widgetWithText(Tab, 'Posts'));
      await tester.pumpAndSettle();
      expect(find.text('Your posts'), findsOneWidget);
      expect(find.text('Published'), findsOneWidget);
      expect(find.text('Awaiting review'), findsOneWidget);
      expect(find.text('Load more posts'), findsOneWidget);
      await tester.ensureVisible(find.text('A private post under review'));
      expect(find.text('A private post under review'), findsOneWidget);
      expect(
        find.text('Only you can see this while it is under review.'),
        findsOneWidget,
      );
      await tester.ensureVisible(
        find.text('Approved; publication is not confirmed yet.'),
      );
      expect(find.text('Approved'), findsOneWidget);
      expect(
        find.text('Approved; publication is not confirmed yet.'),
        findsOneWidget,
      );
      expect(find.text('Visible to followers.'), findsNothing);
    });

    testWidgets('toolbar refresh wins over a slower initial post request', (
      tester,
    ) async {
      final service = _PendingOwnerPostsService();
      await tester.pumpWidget(
        _buildApp(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_fakeUser),
            ),
            ownerPostsServiceProvider.overrideWithValue(service),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
        ),
      );
      await tester.pump();
      await tester.tap(find.widgetWithText(Tab, 'Posts'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pump();
      expect(service.pending, hasLength(1));

      await tester.tap(find.byTooltip('Refresh profile'));
      await tester.pump();
      await tester.pump();
      expect(service.pending, hasLength(2));
      expect(service.cancelTokens.first!.isCancelled, isTrue);
      service.pending[1].complete(
        OwnerPostsPage(
          items: [_post(id: 'new-refresh', body: 'New refresh post')],
          nextCursor: null,
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('New refresh post').hitTestable(), findsOneWidget);

      service.pending[0].complete(
        OwnerPostsPage(
          items: [_post(id: 'old-initial', body: 'Older initial post')],
          nextCursor: null,
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('New refresh post').hitTestable(), findsOneWidget);
      expect(find.text('Older initial post'), findsNothing);
    });

    testWidgets('post timeline recovers from a load error', (tester) async {
      final service = _FakeOwnerPostsService(failuresRemaining: 1);
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_fakeUser),
            ),
            ownerPostsServiceProvider.overrideWithValue(service),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
          child: const MaterialApp(home: ProfileScreen()),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.widgetWithText(Tab, 'Posts'));
      await tester.pumpAndSettle();
      expect(
        find.text(
          'Unable to load your posts. Your profile is still available.',
        ),
        findsOneWidget,
      );
      await tester.tap(find.text('Retry posts'));
      await tester.pumpAndSettle();
      expect(find.text('No posts are available in this list.'), findsOneWidget);
      expect(service.requests, 2);
    });

    testWidgets('owner sees profile actions but not staff tools by default', (
      tester,
    ) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_ownerVisibleUser),
            ),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
          child: const MaterialApp(home: ProfileScreen()),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.text('Editorial Contributor'), findsNothing);
      expect(find.text('Trusted'), findsNothing);
      expect(find.text('Editor'), findsNothing);
      expect(find.text('Moderation hub'), findsNothing);
      expect(find.text('Control Panel'), findsNothing);
      await _scrollTo(tester, find.text('Settings'));
      expect(find.text('Settings'), findsOneWidget);
      expect(find.text('Reputation'), findsNothing);
      await _scrollTo(tester, find.text('Subscription: gold'));
      expect(find.text('Subscription: gold'), findsOneWidget);
    });

    testWidgets('admin owner sees staff tools', (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAdminUser),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_ownerVisibleUser),
            ),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
          child: const MaterialApp(home: ProfileScreen()),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));

      await _scrollTo(tester, find.text('Moderation hub'));
      expect(find.text('Moderation hub'), findsOneWidget);
      expect(find.text('Control Panel'), findsNothing);
      expect(find.text('Reputation'), findsNothing);
    });

    testWidgets('deferred Trust Passport surface is not rendered', (
      tester,
    ) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_ownerVisibleUser),
            ),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
          child: const MaterialApp(home: ProfileScreen()),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('Trust Passport'), findsNothing);
      expect(find.text('Appeals outcomes'), findsNothing);
      expect(find.textContaining('Juror'), findsNothing);
    });

    testWidgets('owner profile actions open their destination routes', (
      tester,
    ) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            ownerPostsServiceProvider.overrideWithValue(
              _FakeOwnerPostsService(),
            ),
            ownerProfileProvider.overrideWith(
              (ref) async => _ownerProfile(_ownerVisibleUser),
            ),
            jwtProvider.overrideWith((ref) async => 'tok'),
            reputationProvider.overrideWith(
              (ref) async => _fakeReputationState,
            ),
          ],
          child: const MaterialApp(home: ProfileScreen()),
        ),
      );
      await tester.pumpAndSettle();

      final editProfile = find.text('Edit profile');
      await _scrollTo(tester, editProfile);
      await tester.tap(editProfile);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('Edit profile'), findsAtLeastNWidgets(1));
      await tester.pageBack();
      await tester.pumpAndSettle();

      await _scrollTo(tester, find.text('Settings'));
      await tester.tap(find.text('Settings'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('Settings'), findsWidgets);
    });

    testWidgets('non-owner does not receive deferred trust surfaces', (
      tester,
    ) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            currentUserProvider.overrideWithValue(_fakeAuthUser),
            publicUserProvider(
              'user-2',
            ).overrideWith((ref) async => _otherUser),
            jwtProvider.overrideWith((ref) async => 'tok'),
          ],
          child: const MaterialApp(home: ProfileScreen(userId: 'user-2')),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.text('Private Person'), findsWidgets);
      expect(find.textContaining('Subscription:'), findsNothing);
      expect(find.text('Settings'), findsNothing);
      expect(find.byTooltip('Open settings'), findsNothing);
      expect(find.text('Edit profile'), findsNothing);
      expect(find.text('Your posts'), findsNothing);
      expect(find.textContaining('Trust Passport'), findsNothing);
      expect(find.text('Reputation'), findsNothing);
    });
  });
}
