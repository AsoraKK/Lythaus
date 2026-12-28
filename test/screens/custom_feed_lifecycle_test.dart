import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/content_recovery_storage.dart';
import 'package:lythaus/state/models/feed_models.dart';
import 'package:lythaus/state/providers/feed_providers.dart';
import 'package:lythaus/ui/screens/home/custom_feed_creation_flow.dart';
import 'package:lythaus/ui/screens/home/home_feed_navigator.dart';
import '../helpers/content_recovery.dart';
import '../helpers/feed_session.dart';

enum _Access { guest, missing, failed, full, allowed }

class _FeedServer {
  final saved = <Map<String, dynamic>>[];
  final requests = <RequestOptions>[];
  bool rejectCreate = false;
  bool hideCreated = false;

  ProviderContainer account([_Access access = _Access.allowed]) {
    final dio = Dio();
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (request, handler) {
          requests.add(request);
          final Map<String, dynamic> data;
          if (request.path == '/api/feed/following') {
            final first = !request.queryParameters.containsKey('cursor');
            data = {
              'items': [
                {
                  'id': first ? 'first' : 'second',
                  'body': 'Followed story',
                  'publishedAt': '2026-03-01T00:00:00Z',
                  'authorId': 'reporter',
                },
              ],
              if (first) 'pageInfo': {'endCursor': 'next'},
            };
          } else if (request.path != '/api/custom-feeds') {
            data = {'items': <Object>[]};
          } else if (request.method == 'GET') {
            data = {'items': hideCreated ? <Object>[] : saved};
          } else {
            if (rejectCreate) {
              handler.reject(
                DioException(requestOptions: request, message: 'unavailable'),
              );
              return;
            }
            data = {'id': 'custom-1', ...request.data as Map<String, dynamic>};
            saved.add(data);
          }
          handler.resolve(
            Response<Map<String, dynamic>>(
              requestOptions: request,
              statusCode: 200,
              data: {'data': data},
            ),
          );
        },
      ),
    );
    final container = ProviderContainer(
      overrides: [
        authStateProvider.overrideWith(
          (_) => FeedTestAuth(
            access == _Access.guest ? null : feedTestUser('member'),
          ),
        ),
        guestModeProvider.overrideWith((_) => access == _Access.guest),
        jwtProvider.overrideWith(
          (_) async => access == _Access.guest ? null : 'synthetic',
        ),
        secureDioProvider.overrideWith((_) => dio),
        contentRecoveryStorageProvider.overrideWithValue(
          MemoryContentRecoveryStorage(),
        ),
        feedEntitlementsProvider.overrideWith((_) async {
          if (access == _Access.missing) return null;
          if (access == _Access.failed) {
            throw StateError('Subscription unavailable');
          }
          return const FeedEntitlements(
            tier: 'Free',
            maxCustomFeeds: 1,
            newsBoardAccess: 'none',
          );
        }),
      ],
    );
    addTearDown(container.dispose);
    return container;
  }
}

Future<void> _choose(WidgetTester tester, String text) async {
  await tester.tap(find.text(text));
  await tester.pumpAndSettle();
}

Future<void> _confirm(
  WidgetTester tester,
  ProviderContainer account, {
  bool local = false,
}) async {
  account
      .read(customFeedDraftProvider.notifier)
      .updateRefinements(
        const FeedRefinements(includeKeywords: ['music', 'culture']),
      );
  await _choose(tester, 'Text posts');
  await _choose(tester, 'Next');
  await _choose(tester, local ? 'Local' : 'From people I follow');
  await _choose(tester, 'Next');
  await _choose(tester, 'Next');
  await tester.enterText(find.byType(TextField).first, 'Arts');
  await _choose(tester, 'Next');
  expect(find.text('music, culture'), findsOneWidget);
  expect(find.text(local ? 'Local' : 'From people I follow'), findsOneWidget);
  await _choose(tester, 'Set as home feed');
  await _choose(tester, 'Create');
}

Future<void> _open(WidgetTester tester, ProviderContainer account) async {
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: account,
      child: MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute<String>(
                  builder: (context) => const CustomFeedCreationFlow(),
                ),
              ),
              child: const Text('Add feed'),
            ),
          ),
        ),
      ),
    ),
  );
  await _choose(tester, 'Add feed');
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  for (final access in [
    _Access.guest,
    _Access.missing,
    _Access.failed,
    _Access.full,
  ]) {
    testWidgets('custom feed protects draft and skips creation for $access', (
      tester,
    ) async {
      final server = _FeedServer();
      if (access == _Access.full) {
        server.saved.add({
          'id': 'existing',
          'name': 'Existing',
          'rules': [
            {'topic': 'local'},
            {'topic': 'sports'},
          ],
        });
      }
      final account = server.account(access);
      await _open(tester, account);
      await _confirm(tester, account);
      final message = switch (access) {
        _Access.guest => 'Sign in to create a custom feed.',
        _Access.full => 'Your Free access allows 1 custom feed.',
        _ => 'Could not confirm your custom-feed access.',
      };
      expect(find.textContaining(message), findsOneWidget);
      expect(server.requests.where((r) => r.method == 'POST'), isEmpty);
      expect(account.read(customFeedDraftProvider).name, 'Arts');
      if (access == _Access.full) {
        final existing = (await account.read(
          customFeedsProvider.future,
        )).single;
        expect(existing.refinements.includeKeywords, ['local', 'sports']);
        expect(existing.sorting, SortingRule.newest);
      }
    });
  }

  testWidgets(
    'retry keeps filters and successful creation selects the saved feed',
    (tester) async {
      final server = _FeedServer()..rejectCreate = true;
      final account = server.account();
      await _open(tester, account);
      await _confirm(tester, account, local: true);
      expect(find.textContaining('Could not create feed'), findsOneWidget);
      expect(account.read(customFeedDraftProvider).name, 'Arts');
      server.rejectCreate = false;
      await _choose(tester, 'Create');
      expect(find.text('Add feed'), findsOneWidget);
      final requests = server.requests.where((r) => r.method == 'POST');
      expect(requests, hasLength(2));
      expect(requests.last.headers['Authorization'], 'Bearer synthetic');
      expect(requests.last.headers['Idempotency-Key'], isNotEmpty);
      final feeds = account.read(feedListProvider);
      final created = feeds[account.read(currentFeedIndexProvider)];
      expect(created.id, 'custom-1');
      expect(created.isHome, isTrue);
      expect(feeds.first.isHome, isFalse);
      expect(created.refinements.includeKeywords, ['music', 'culture']);
      expect(created.sorting, SortingRule.local);
      expect(account.read(customFeedDraftProvider).name, isEmpty);
    },
  );

  testWidgets(
    'an empty refresh after creation does not submit the feed again',
    (tester) async {
      final server = _FeedServer()..hideCreated = true;
      final account = server.account();
      await _open(tester, account);
      await _confirm(tester, account);
      expect(server.saved, hasLength(1));
      expect(find.text('Add feed'), findsOneWidget);
      expect(account.read(customFeedDraftProvider).name, isEmpty);
    },
  );

  testWidgets('navigator selects a newly created feed and refreshes it', (
    tester,
  ) async {
    final server = _FeedServer();
    final account = server.account();
    final key = GlobalKey<HomeFeedNavigatorState>();
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: account,
        child: MaterialApp(
          home: HomeFeedNavigator(key: key, initialFeedId: '_custom'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    key.currentState!.createFeed();
    await tester.pumpAndSettle();
    await _confirm(tester, account);
    expect(key.currentState!.selectedFeedId, 'custom-1');
    final before = server.requests.length;
    key.currentState!.refreshFeed();
    await tester.pumpAndSettle();
    expect(server.requests.length, greaterThan(before));
    expect(server.requests.last.path, '/api/custom-feeds/custom-1/items');
  });

  test(
    'Following uses authenticated cursor requests and appends only new items',
    () async {
      final server = _FeedServer();
      final account = server.account();
      final initial = await account.read(
        liveFeedItemsProvider(followingFeedModel).future,
      );
      expect(initial.single.id, 'first');
      final stream = liveFeedStateProvider(followingFeedModel);
      final notifier = account.read(stream.notifier);
      await notifier.refresh();
      expect(account.read(stream).nextCursor, 'next');
      await notifier.loadMore();
      expect(account.read(stream).items.map((p) => p.id), ['first', 'second']);
      expect(account.read(stream).hasMore, isFalse);
      expect(server.requests.last.queryParameters['cursor'], 'next');
      expect(server.requests.last.headers['Authorization'], 'Bearer synthetic');
    },
  );
}
