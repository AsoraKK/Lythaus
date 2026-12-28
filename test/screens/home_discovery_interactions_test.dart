import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/content_recovery_storage.dart';
import 'package:lythaus/features/feed/application/discovery_settings.dart';
import 'package:lythaus/features/feed/domain/models.dart'
    show DiscoveryMetadata;
import 'package:lythaus/features/feed/presentation/discovery_settings_screen.dart';
import 'package:lythaus/features/feed/presentation/discovery_visibility.dart';
import 'package:lythaus/state/models/feed_models.dart';
import 'package:lythaus/state/providers/feed_providers.dart';
import 'package:lythaus/ui/components/feed_navigation_rail.dart';
import 'package:lythaus/ui/screens/home/discover_feed.dart';
import 'package:lythaus/ui/screens/home/home_feed_navigator.dart';

import '../helpers/content_recovery.dart';
import '../helpers/feed_session.dart';

final _discover = followingFeedModel.copyWith(
  id: 'discover',
  name: 'Discovery',
  sorting: SortingRule.relevant,
);
final _custom = _discover.copyWith(
  id: 'local',
  name: 'Local',
  type: FeedType.custom,
  isCustom: true,
);

FeedItem _item(String id, {String? receipt}) => FeedItem(
  id: id,
  feedId: 'discover',
  author: 'Reporter',
  authorId: 'reporter',
  contentType: ContentType.text,
  title: '',
  body: 'Science report $id',
  discovery: DiscoveryMetadata(receipt: receipt),
  publishedAt: DateTime.utc(2026),
);

class _Pages extends LiveFeedController {
  _Pages({bool failed = false})
    : super(
        failed
            ? const LiveFeedState(errorMessage: 'Could not reach the server')
            : _first(),
      );

  static LiveFeedState _first() => LiveFeedState(
    items: [for (var i = 1; i <= 10; ++i) _item('$i')],
    nextCursor: 'next',
  );

  int refreshes = 0;
  int pages = 0;
  @override
  Future<void> refresh() async {
    refreshes++;
    state = _first();
  }

  @override
  Future<void> loadMore() async {
    if (!state.hasMore) return;
    pages++;
    state = LiveFeedState(items: [...state.items, _item('last')]);
  }
}

ProviderContainer _account({Map<String, _Pages>? feeds, bool guest = false}) {
  final container = ProviderContainer(
    overrides: [
      authStateProvider.overrideWith(
        (_) => FeedTestAuth(guest ? null : feedTestUser('member')),
      ),
      guestModeProvider.overrideWith((_) => guest),
      jwtProvider.overrideWith((_) async => guest ? null : 'synthetic'),
      contentRecoveryStorageProvider.overrideWithValue(
        MemoryContentRecoveryStorage(),
      ),
      feedEntitlementsProvider.overrideWith(
        (_) async => const FeedEntitlements(
          tier: 'Black',
          maxCustomFeeds: 3,
          newsBoardAccess: 'full',
        ),
      ),
      feedListProvider.overrideWithValue([
        _discover,
        newsBoardFeedModel,
        _custom,
      ]),
      customFeedsProvider.overrideWith((_) async => [_custom]),
      liveFeedStateProvider.overrideWith((_, feed) {
        final controller = _Pages(failed: feed.id == 'news');
        feeds?[feed.id] = controller;
        return controller;
      }),
    ],
  );
  addTearDown(container.dispose);
  return container;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  testWidgets(
    'keyboard navigation clamps to the first and last available feed',
    (tester) async {
      var selected = 'discover';
      final selectedFeeds = <String>[];
      final focus = FocusNode();
      addTearDown(focus.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StatefulBuilder(
              builder: (_, update) => FeedNavigationRail(
                ids: const ['discover', 'news', 'following'],
                labels: const ['Discover', 'News', 'Following'],
                selectedId: selected,
                selectedFocusNode: focus,
                onSelect: (id) => update(() {
                  selected = id;
                  selectedFeeds.add(id);
                }),
              ),
            ),
          ),
        ),
      );
      for (final key in [
        LogicalKeyboardKey.arrowLeft,
        LogicalKeyboardKey.arrowRight,
        LogicalKeyboardKey.end,
        LogicalKeyboardKey.arrowRight,
        LogicalKeyboardKey.home,
      ]) {
        focus.requestFocus();
        await tester.pump();
        await tester.sendKeyEvent(key);
        await tester.pumpAndSettle();
      }
      expect(selectedFeeds, ['news', 'following', 'discover']);
      expect(find.byTooltip('Discover · Feed controls'), findsOneWidget);
    },
  );

  test(
    'a receipt preserves server order and a strict empty selection has no fallback',
    () {
      final items = [_item('unranked', receipt: 'served'), _item('priority')];
      const settings = DiscoverySettings(interests: ['priority']);
      expect(settings.select(items), items);
      expect(settings.select(items, preview: true).first.id, 'priority');
      expect(
        const DiscoverySettings(mode: DiscoveryMode.strict).select(items),
        isEmpty,
      );
    },
  );

  test(
    'restored feed position survives a pill change and resets on a vanished anchor',
    () {
      const saved = FeedRestoreSnapshot(
        lastVisibleItemId: 'anchor',
        offset: 500,
      );
      final snapshot = saved.copyWith(showNewPostsPill: true);
      final result = computeFeedRestoreResult(
        items: [_item('anchor')],
        snapshot: snapshot,
      );
      expect(result.offset, 500);
      expect(result.showNewPostsPill, isTrue);
      expect(result.usedFallback, isFalse);
      expect(saved.showNewPostsPill, isFalse);
      final moved = snapshot.copyWith(
        lastVisibleItemId: 'missing',
        offset: 200,
      );
      final fallback = computeFeedRestoreResult(
        items: [_item('anchor')],
        snapshot: moved,
      );
      expect(fallback.usedFallback, isTrue);
      expect(fallback.offset, 0);
    },
  );

  testWidgets(
    'a matched post offers its reason and three paths to change interests',
    (tester) async {
      final account = _account(guest: true);
      String? opened;
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: account,
          child: MaterialApp(
            home: Scaffold(
              body: DiscoverFeed(
                feed: _discover,
                settings: const DiscoverySettings(
                  mode: DiscoveryMode.strict,
                  interests: ['science'],
                ),
                items: [_item('match', receipt: 'seen')],
                onOpenItem: (item) async {
                  opened = item.id;
                },
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Your selected interests.'), findsOneWidget);
      expect(find.byType(DiscoveryVisibility), findsOneWidget);
      await tester.tap(find.text('Science report match'));
      await tester.pumpAndSettle();
      expect(opened, 'match');
      for (final action in [
        find.byTooltip('Personalise Discovery'),
        find.text('science · Edit interests'),
        find.text('Broaden your interests'),
      ]) {
        await tester.tap(action);
        await tester.pumpAndSettle();
        expect(find.byType(DiscoverySettingsScreen), findsOneWidget);
        await tester.pageBack();
        await tester.pumpAndSettle();
      }
    },
  );

  testWidgets(
    'a filtered empty page offers older results before changing preferences',
    (tester) async {
      final account = _account(guest: true);
      var pages = 0;
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: account,
          child: MaterialApp(
            home: Scaffold(
              body: StatefulBuilder(
                builder: (_, update) => DiscoverFeed(
                  feed: _discover,
                  items: const [],
                  settings: const DiscoverySettings(
                    interests: ['science'],
                    excluded: ['spam'],
                  ),
                  hasMore: pages == 0,
                  onLoadMore: () => update(() {
                    pages++;
                  }),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Selected for your interests.'), findsOneWidget);
      await tester.tap(find.text('Explore older posts'));
      await tester.pumpAndSettle();
      expect(pages, 1);
      await tester.tap(find.text('Edit interests'));
      await tester.pumpAndSettle();
      expect(find.byType(DiscoverySettingsScreen), findsOneWidget);
    },
  );

  testWidgets(
    'selecting Following keeps route parameters and refreshes the chosen feed',
    (tester) async {
      final pages = <String, _Pages>{};
      final account = _account(feeds: pages);
      final navigator = GlobalKey<HomeFeedNavigatorState>();
      final router = GoRouter(
        initialLocation: '/?origin=profile',
        routes: [
          GoRoute(
            path: '/',
            builder: (_, state) => HomeFeedNavigator(
              key: navigator,
              initialFeedId: state.uri.queryParameters['feed'],
            ),
          ),
          GoRoute(
            path: '/trending',
            builder: (_, state) => const Text('Trending page'),
          ),
        ],
      );
      addTearDown(router.dispose);
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: account,
          child: MaterialApp.router(routerConfig: router),
        ),
      );
      await tester.pumpAndSettle();
      navigator.currentState!.selectFeed('following');
      await tester.pumpAndSettle();
      expect(router.routeInformationProvider.value.uri.queryParameters, {
        'origin': 'profile',
        'feed': 'following',
      });
      expect(navigator.currentState!.selectedFeedId, 'following');
      navigator.currentState!.refreshFeed();
      await tester.pumpAndSettle();
      expect(pages['following']!.refreshes, 1);
      navigator.currentState!.showTrending();
      await tester.pumpAndSettle();
      expect(find.text('Trending page'), findsOneWidget);
    },
  );

  for (final id in ['discover', 'news', 'local']) {
    testWidgets('$id refresh and scroll request the correct next page', (
      tester,
    ) async {
      final pages = <String, _Pages>{};
      final account = _account(feeds: pages);
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: account,
          child: MaterialApp(home: HomeFeedNavigator(initialFeedId: id)),
        ),
      );
      await tester.pumpAndSettle();
      if (id == 'news') {
        expect(find.text('Could not reach the server'), findsOneWidget);
        await tester.tap(find.text('Retry'));
        await tester.pumpAndSettle();
      }
      expect(find.text('Science report 1'), findsOneWidget);
      final indicator = tester.state<RefreshIndicatorState>(
        find.byType(RefreshIndicator),
      );
      final refresh = indicator.show();
      await tester.pumpAndSettle();
      await refresh;
      expect(pages[id]!.refreshes, id == 'news' ? 2 : 1);
      await tester.scrollUntilVisible(
        find.text('Science report last'),
        390,
        scrollable: find
            .descendant(
              of: find.byType(CustomScrollView),
              matching: find.byType(Scrollable),
            )
            .first,
        maxScrolls: 24,
      );
      await tester.pumpAndSettle();
      expect(pages[id]!.pages, 1);
      expect(find.text('Science report last'), findsOneWidget);
    });
  }
}
