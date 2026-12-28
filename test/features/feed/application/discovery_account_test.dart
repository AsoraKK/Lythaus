import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/discovery_settings.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';
import 'package:lythaus/features/feed/presentation/company_screen.dart';
import 'package:lythaus/features/feed/presentation/discovery_settings_screen.dart';
import 'package:lythaus/features/feed/presentation/discovery_visibility.dart';
import 'package:lythaus/state/models/feed_models.dart';
import 'package:lythaus/state/providers/feed_providers.dart';
import 'package:lythaus/ui/screens/home/home_feed_navigator.dart';

import '../../../helpers/feed_session.dart';

// Exercise the production sync client independently of its rollout flag.
class _SyncedDiscovery extends DiscoveryController {
  _SyncedDiscovery(Ref ref)
    : super(
        ref,
        ref.watch(feedReadSessionProvider),
        'member',
        ref.watch(discoveryStoreProvider),
      );
  @override
  bool get sync => true;
}

class _PreviewFeed extends LiveFeedController {
  _PreviewFeed()
    : super(
        LiveFeedState(
          items: [
            for (final subject in ['science', 'arts'])
              FeedItem(
                id: subject,
                feedId: 'discover',
                author: 'Writer',
                contentType: ContentType.text,
                title: '',
                body: 'New $subject story',
                publishedAt: DateTime.utc(2026),
              ),
          ],
        ),
      );
  @override
  Future<void> refresh() async {}
  @override
  Future<void> loadMore() async {}
}

class _UnavailableStore extends DiscoveryStore {
  @override
  Future<void> write(String account, DiscoveryDeviceState value) async {
    throw StateError('No storage');
  }
}

ProviderContainer _account(
  Dio dio, {
  DiscoveryStore store = const DiscoveryStore(),
}) {
  final container = ProviderContainer(
    overrides: [
      authStateProvider.overrideWith(
        (_) => FeedTestAuth(feedTestUser('member')),
      ),
      guestModeProvider.overrideWith((_) => false),
      jwtProvider.overrideWith((_) async => 'synthetic'),
      secureDioProvider.overrideWith((_) => dio),
      feedEntitlementsProvider.overrideWith((_) async => null),
      customFeedsProvider.overrideWith((_) async => []),
      discoveryStoreProvider.overrideWith((_) => store),
      discoverySettingsProvider.overrideWith(_SyncedDiscovery.new),
      liveFeedStateProvider.overrideWith((_, feed) => _PreviewFeed()),
    ],
  );
  addTearDown(container.dispose);
  return container;
}

Dio _server(Map<String, dynamic> Function(RequestOptions) respond) {
  final dio = Dio();
  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (request, handler) {
        final data = respond(request);
        if (data['error'] case final int status) {
          handler.reject(
            DioException(
              requestOptions: request,
              type: DioExceptionType.badResponse,
              response: Response<void>(
                requestOptions: request,
                statusCode: status,
              ),
            ),
          );
        } else {
          handler.resolve(
            Response<Map<String, dynamic>>(
              requestOptions: request,
              statusCode: 200,
              data: {'data': data},
            ),
          );
        }
      },
    ),
  );
  return dio;
}

Future<void> _display(
  WidgetTester tester,
  ProviderContainer container, {
  Widget screen = const DiscoverySettingsScreen(),
}) async {
  await tester.binding.setSurfaceSize(const Size(850, 2200));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp(home: screen),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, String label) async {
  await tester.tap(find.text(label));
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  testWidgets(
    'inactive screens do not earn impressions and resuming restarts the timer',
    (tester) async {
      final receipts = <String>[];
      final account = _account(
        _server((request) {
          if (request.path == '/api/feed/impressions') {
            receipts.add(request.data['receipt'] as String);
          }
          return {};
        }),
      );
      await _display(
        tester,
        account,
        screen: const Scaffold(
          body: SingleChildScrollView(
            child: DiscoveryVisibility(
              receipt: 'story',
              child: SizedBox(width: 200, height: 170),
            ),
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 500));
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.scheduleFrame();
      await tester.pump();
      await tester.pump(const Duration(seconds: 2));
      expect(receipts, isEmpty);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      tester.binding.scheduleFrame();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 750));
      expect(receipts, isEmpty);
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pumpAndSettle();
      expect(receipts, ['story']);
    },
  );

  testWidgets(
    'Discovery waits for settings to load before showing matching results',
    (tester) async {
      var offline = true;
      final account = _account(
        _server((request) {
          if (offline) return {'error': 503};
          return {
            'revision': 1,
            'settings': {
              'mode': 'strict',
              'interests': ['science'],
            },
          };
        }),
      );
      await _display(tester, account, screen: const HomeFeedNavigator());
      expect(find.text('New arts story'), findsNothing);
      expect(account.read(discoverySettingsProvider).hasError, isTrue);
      offline = false;
      await _tap(tester, 'Couldn’t load Discovery settings. Retry');
      expect(find.text('New science story'), findsOneWidget);
      expect(find.text('New arts story'), findsNothing);
      expect(account.read(discoverySettingsProvider).requireValue.revision, 1);
    },
  );

  testWidgets('interest limit keeps the extra topic out of the draft', (
    tester,
  ) async {
    final account = _account(
      _server(
        (request) => {
          'revision': 1,
          'settings': {'interests': List.generate(40, (i) => 'topic $i')},
        },
      ),
    );
    await _display(tester, account);
    await _tap(tester, 'science');
    expect(find.text('Choose up to 40 entries per list.'), findsOneWidget);
    expect(find.byTooltip('Remove science'), findsNothing);
    await tester.tap(find.byTooltip('Remove topic 0'));
    await tester.pumpAndSettle();
    await _tap(tester, 'science');
    expect(find.byTooltip('Remove science'), findsOneWidget);
  });

  testWidgets(
    'retry and reload preserve local history and discard a stale draft',
    (tester) async {
      var reads = 0;
      final writes = <RequestOptions>[];
      final account = _account(
        _server((request) {
          if (request.method == 'PUT') {
            writes.add(request);
            return {'error': 409};
          }
          if (++reads == 1) return {'error': 503};
          return {
            'revision': reads,
            'settings': {
              'interests': [reads == 2 ? 'sky' : 'sea'],
            },
          };
        }),
      );
      await _display(tester, account);
      await _tap(tester, 'Couldn’t load your settings. Retry');
      final controller = account.read(discoverySettingsProvider.notifier);
      await controller.record('private term');
      await tester.pumpAndSettle();
      await _tap(tester, 'sky');
      await _tap(tester, 'Apply to Discovery');
      final write = writes.single;
      expect(write.path, '/api/feed/discovery-settings');
      expect(write.headers['Authorization'], 'Bearer synthetic');
      expect(write.data['revision'], 2);
      expect(write.data['settings']['favourites'], ['sky']);
      expect(write.data.toString(), isNot(contains('private term')));
      expect(find.textContaining('Another device'), findsOneWidget);
      await _tap(tester, 'Reload saved preferences');
      expect(find.text('sea'), findsOneWidget);
      expect(find.text('sky'), findsNothing);
      expect(find.text('private term'), findsOneWidget);
      expect(writes, hasLength(1));
    },
  );

  testWidgets(
    'suggestions can be added, individually dismissed or forgotten locally',
    (tester) async {
      final requests = <String>[];
      final account = _account(
        _server((request) {
          requests.add(request.method);
          return {'revision': 0, 'settings': <String, dynamic>{}};
        }),
      );
      await _display(tester, account);
      final controller = account.read(discoverySettingsProvider.notifier);
      for (final term in ['ocean', 'birds', 'trains']) {
        await controller.record(term);
      }
      await tester.pumpAndSettle();
      await _tap(tester, 'ocean');
      expect(find.byTooltip('Remove ocean'), findsOneWidget);
      final birds = find.widgetWithText(InputChip, 'birds');
      await tester.tap(
        find.descendant(of: birds, matching: find.byType(Icon)).last,
      );
      await tester.pumpAndSettle();
      expect(
        account.read(discoverySettingsProvider).requireValue.suggestions,
        unorderedEquals(['ocean', 'trains']),
      );
      await _tap(tester, 'Clear search suggestions');
      await _tap(tester, 'Remember searches on this device');
      await controller.record('omitted');
      final saved = await const DiscoveryStore().read('member');
      expect(saved.remember, isFalse);
      expect(saved.counts, isEmpty);
      expect(saved.settings.interests, isEmpty);
      expect(requests, ['GET']);
    },
  );

  testWidgets(
    'strict filters require an interest and preview applies unsaved edits',
    (tester) async {
      final account = _account(
        _server((_) => {'revision': 1, 'settings': <String, dynamic>{}}),
      );
      await _display(tester, account);
      await tester.enterText(find.byType(TextField).first, '!!!');
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await tester.pumpAndSettle();
      expect(find.text('Use a name up to 80 characters.'), findsOneWidget);
      await _tap(tester, 'Selected interests only');
      await _tap(tester, 'Apply to Discovery');
      expect(
        find.textContaining('Choose at least one subject'),
        findsOneWidget,
      );
      await _tap(tester, 'science');
      await _tap(tester, 'Posts');
      await _tap(tester, 'Preview your feed');
      expect(find.text('1 of 2 loaded posts match.'), findsOneWidget);
      expect(find.text('New science story'), findsOneWidget);
      expect(find.text('New arts story'), findsNothing);
      await tester.enterText(find.byType(TextField).at(1), 'science');
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await tester.pumpAndSettle();
      await _tap(tester, 'Apply to Discovery');
      expect(
        find.textContaining('Remove subjects that appear'),
        findsOneWidget,
      );
      await tester.tap(find.byTooltip('Remove science').last);
      await tester.pumpAndSettle();
      await _tap(tester, 'Reset preferences');
      expect(find.text('2 of 2 loaded posts match.'), findsOneWidget);
      expect(
        account.read(discoverySettingsProvider).requireValue.settings.interests,
        isEmpty,
      );
    },
  );

  test(
    'synced preferences survive unavailable local storage but history stays local',
    () async {
      final account = _account(
        _server(
          (request) => {
            'revision': request.method == 'GET' ? 1 : 2,
            'settings': request.data?['settings'] ?? <String, dynamic>{},
          },
        ),
        store: _UnavailableStore(),
      );
      final controller = account.read(discoverySettingsProvider.notifier);
      await controller.record('travel');
      expect(controller.temporary, isTrue);
      await controller.save(const DiscoverySettings(interests: ['travel']));
      final state = account.read(discoverySettingsProvider).requireValue;
      expect(state.revision, 2);
      expect(state.settings.interests, ['travel']);
      expect(state.counts, isEmpty);
    },
  );

  testWidgets(
    'declined company validates, retries and refreshes a corrected request',
    (tester) async {
      var reads = 0;
      final writes = <RequestOptions>[];
      final account = _account(
        _server((request) {
          if (request.method == 'POST') {
            writes.add(request);
            return writes.length == 1 ? {'error': 503} : {};
          }
          if (++reads == 1) return {'error': 503};
          return {
            'account': {
              'name': 'Company',
              'domain': 'company.test',
              'status': writes.length == 2 ? 'pending' : 'declined',
            },
          };
        }),
      );
      await _display(tester, account, screen: const CompanyScreen());
      await _tap(tester, 'Couldn’t load your company. Retry');
      expect(find.textContaining('Declined.'), findsOneWidget);
      await _tap(tester, 'Refresh status');
      expect(reads, 3);
      await tester.enterText(find.byType(TextField).first, ' Company ');
      await tester.enterText(find.byType(TextField).last, 'company.test/path');
      await _tap(tester, 'Request verification');
      expect(find.textContaining('Enter the company name'), findsOneWidget);
      expect(writes, isEmpty);
      await tester.enterText(find.byType(TextField).last, ' company.test ');
      await _tap(tester, 'Request verification');
      expect(
        find.textContaining('Couldn’t confirm submission'),
        findsOneWidget,
      );
      await _tap(tester, 'Request verification');
      expect(writes.last.path, '/api/company');
      expect(writes.last.data, {'name': 'Company', 'domain': 'company.test'});
      expect(find.text('Awaiting verification'), findsOneWidget);
      expect(find.text('Request verification'), findsNothing);
    },
  );
}
