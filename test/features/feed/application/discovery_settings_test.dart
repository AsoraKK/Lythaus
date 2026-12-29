import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/discovery_settings.dart';
import 'package:lythaus/features/feed/domain/models.dart'
    show DiscoveryMetadata;
import 'package:lythaus/features/feed/presentation/discovery_settings_screen.dart';
import 'package:lythaus/features/feed/presentation/company_screen.dart';
import 'package:lythaus/features/feed/presentation/content_submission_gate.dart';
import 'package:lythaus/features/feed/presentation/discovery_visibility.dart';
import 'package:lythaus/features/feed/application/social_feed_service.dart';
import 'package:lythaus/state/models/feed_models.dart';
import '../../../helpers/feed_session.dart';

FeedItem item(
  String text,
  int day, {
  String author = 'writer',
  String? receipt,
}) => FeedItem(
  id: text,
  feedId: 'discover',
  author: author,
  contentType: ContentType.text,
  title: '',
  body: text,
  publishedAt: DateTime.utc(2026, 11, day),
  discovery: DiscoveryMetadata(
    language: 'en',
    region: 'ZA',
    handle: author,
    receipt: receipt,
  ),
);

class _ObservedPost extends FeedItem {
  _ObservedPost(this.onRead)
    : super(
        id: 'post',
        feedId: 'discover',
        author: 'Writer',
        authorId: '42',
        contentType: ContentType.text,
        title: 'Field',
        body: '  NOTES\nfrom a coast',
        tags: const ['Forest'],
        discovery: const DiscoveryMetadata(handle: 'Reporter', topic: 'Cities'),
        publishedAt: DateTime.utc(2026),
      );

  final VoidCallback onRead;

  @override
  String get body {
    onRead();
    return super.body;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));
  test('filtering and prioritisation share a single body read', () {
    var reads = 0;
    final post = _ObservedPost(() => reads++);
    const defaults = DiscoverySettings();
    expect(defaults.select([post]), [post]);
    expect(defaults.match(post), isNull);
    for (final key in ['@writer', '42', 'reporter']) {
      final blocked = DiscoverySettings(hiddenAuthors: [key], excluded: ['x']);
      expect(blocked.select([post]), isEmpty);
    }
    expect(reads, 0);
    const settings = DiscoverySettings(
      mode: DiscoveryMode.strict,
      interests: ['field notes'],
      favourites: ['forest cities'],
      excluded: ['spam'],
    );
    expect(settings.select([post]), [post]);
    expect(reads, 1);
    expect(settings.match(post), 'forest cities');
    expect(
      settings.withField('favourites', <String>[]).match(post),
      'field notes',
    );
  });

  test('only an eligible receipt preserves server order outside preview', () {
    const settings = DiscoverySettings(
      interests: ['ocean', 'forest'],
      favourites: ['forest'],
      excluded: ['spam'],
    );
    final city = item('city', 1);
    final ocean = item('ocean', 2);
    final forest = item('forest', 3);
    final receipt = item('coast', 4, receipt: 'server');
    final rows = [city, ocean, forest, receipt];
    expect(settings.select(rows), rows);
    expect(settings.select(rows, preview: true), [
      forest,
      ocean,
      city,
      receipt,
    ]);
    expect(
      settings.select([city, ocean, forest, item('spam', 5, receipt: 'x')]),
      [forest, ocean, city],
    );
    final strict = settings.withField('mode', 'strict');
    expect(strict.select(rows), [forest, ocean]);
    expect(rows, [city, ocean, forest, receipt]);
  });
  testWidgets(
    'a view needs a second of continuous visibility and is sent once',
    (tester) async {
      final receipts = <String>[];
      final dio = Dio();
      final scroll = ScrollController();
      addTearDown(scroll.dispose);
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (request, handler) {
            expect(request.path, '/api/feed/impressions');
            receipts.add(request.data['receipt'] as String);
            handler.resolve(
              Response<void>(requestOptions: request, statusCode: 200),
            );
          },
        ),
      );
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authStateProvider.overrideWith(
              (_) => FeedTestAuth(feedTestUser('member')),
            ),
            guestModeProvider.overrideWith((_) => false),
            jwtProvider.overrideWith((_) async => 'synthetic'),
            secureDioProvider.overrideWith((_) => dio),
          ],
          child: MaterialApp(
            home: Scaffold(
              body: SingleChildScrollView(
                controller: scroll,
                child: const Column(
                  children: [
                    DiscoveryVisibility(
                      receipt: 'visible',
                      child: SizedBox(height: 140, width: 200),
                    ),
                    SizedBox(height: 850),
                    DiscoveryVisibility(
                      receipt: 'offscreen',
                      child: SizedBox(height: 140, width: 200),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 650));
      scroll.jumpTo(200);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));
      expect(receipts, isEmpty);
      scroll.jumpTo(0);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 1010));
      await tester.pump(const Duration(seconds: 2));
      expect(receipts, ['visible']);
    },
  );
  if (discoverySyncEnabled) {
    testWidgets(
      'a conflicting edit can reload the latest account revision without sending local history',
      (tester) async {
        final dio = Dio();
        int loads = 0;
        final writes = <Map<String, dynamic>>[];
        dio.interceptors.add(
          InterceptorsWrapper(
            onRequest: (r, h) {
              if (r.method == 'PUT') {
                writes.add(r.data as Map<String, dynamic>);
                h.reject(
                  DioException(
                    requestOptions: r,
                    response: Response<void>(
                      requestOptions: r,
                      statusCode: 409,
                    ),
                    type: DioExceptionType.badResponse,
                  ),
                );
                return;
              }
              loads++;
              h.resolve(
                Response<Map<String, dynamic>>(
                  requestOptions: r,
                  statusCode: 200,
                  data: {
                    'revision': loads,
                    'settings': {
                      'interests': [loads == 1 ? 'oceans' : 'mountains'],
                    },
                  },
                ),
              );
            },
          ),
        );
        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (_) => FeedTestAuth(feedTestUser('member')),
              ),
              guestModeProvider.overrideWith((_) => false),
              jwtProvider.overrideWith((_) async => 'synthetic'),
              secureDioProvider.overrideWith((_) => dio),
            ],
            child: const MaterialApp(home: DiscoverySettingsScreen()),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('oceans'), findsOneWidget);
        await tester.tap(find.text('oceans'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Apply to Discovery'));
        await tester.pumpAndSettle();
        expect(writes.single.keys, unorderedEquals(['settings', 'revision']));
        expect(writes.single['revision'], 1);
        expect(writes.single['settings']['favourites'], ['oceans']);
        expect(writes.single['settings'], isNot(contains('counts')));
        await tester.tap(find.text('Reload saved preferences'));
        await tester.pumpAndSettle();
        expect(find.text('mountains'), findsOneWidget);
        expect(find.text('oceans'), findsNothing);
        expect(writes.length, 1);
      },
    );
  }
  test('search transport keeps tag requests distinct from full text', () async {
    final dio = Dio();
    final requests = <RequestOptions>[];
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (r, h) {
          requests.add(r);
          h.resolve(
            Response<Map<String, dynamic>>(
              requestOptions: r,
              statusCode: 200,
              data: {'items': <Object>[], 'nextCursor': null},
            ),
          );
        },
      ),
    );
    final feed = SocialFeedService(dio);
    await feed.getDiscoverFeed(tag: '#civic');
    await feed.getDiscoverFeed(tag: 'local elections');
    expect(requests.first.queryParameters['tag'], '#civic');
    expect(
      requests.last.queryParameters[discoverySyncEnabled ? 'q' : 'tag'],
      'local elections',
    );
    if (developingStoriesEnabled) {
      await feed.getTrendingFeed();
      expect(requests.last.path, '/feed/developing');
    }
  });
  test(
    'priority, strict interests, author exclusions and newest mode apply independently',
    () {
      final rows = [
        item('city', 6),
        item('ocean', 5),
        item('ocean trap', 4),
        item('forest', 3),
        item('ocean news', 1, author: 'muted'),
      ];
      const settings = DiscoverySettings(
        interests: ['ocean', 'forest'],
        favourites: ['forest'],
        excluded: ['trap'],
        languages: ['en'],
        regions: ['za'],
        formats: ['text'],
        hiddenAuthors: ['@muted'],
      );
      List<String> ids(DiscoverySettings s) =>
          s.select(rows).map((p) => p.id).toList();
      expect(ids(settings), ['forest', 'ocean', 'city']);
      expect(ids(settings.withField('mode', 'strict')), ['forest', 'ocean']);
      expect(ids(settings.withField('mode', 'newest')), [
        'city',
        'ocean',
        'forest',
      ]);
      expect(ids(settings.withField('regions', ['gb'])), isEmpty);
      expect(
        DiscoverySettings.fromJson(settings.toJson()).toJson(),
        settings.toJson(),
      );
      expect(
        settings
            .select([item('city', 2, receipt: 'receipt'), rows[3]])
            .first
            .id,
        'city',
      );
    },
  );
  test(
    'search frequency never adds interests and disabling clears local history',
    () async {
      var state = const DiscoveryDeviceState()
          .record('forest')
          .record('#ocean')
          .record(' Ocean ');
      expect(state.suggestions, ['ocean', 'forest']);
      expect(state.settings.interests, isEmpty);
      expect(state.settings.toJson(), isNot(contains('counts')));
      expect(state.record('private@example.org').counts, state.counts);
      for (var i = 0; i < 50; i++) {
        state = state.record('term$i');
      }
      expect(state.counts.length, 40);
      const store = DiscoveryStore();
      await store.write('member1', state);
      expect((await store.read('member2')).counts, isEmpty);
      expect((await store.read('member1')).counts, state.counts);
      await store.write(
        'member1',
        state.update(remember: false).record('private'),
      );
      expect((await store.read('member1')).counts, isEmpty);
    },
  );
  testWidgets(
    'guest can add and prioritise a subject without persisting it to an account',
    (tester) async {
      final container = ProviderContainer(
        overrides: [
          authStateProvider.overrideWith((_) => FeedTestAuth(null)),
          guestModeProvider.overrideWith((_) => true),
        ],
      );
      addTearDown(container.dispose);
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            home: Builder(
              builder: (context) => TextButton(
                onPressed: () => openDiscoverySettings(context),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      expect(find.textContaining('guest session'), findsOneWidget);
      await tester.enterText(find.byType(TextField).first, '  Ocean ');
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await tester.pumpAndSettle();
      await tester.tap(find.text('ocean'));
      await tester.pumpAndSettle();
      expect(
        container
            .read(discoverySettingsProvider)
            .requireValue
            .settings
            .interests,
        isEmpty,
      );
      await tester.tap(find.text('Apply to Discovery'));
      await tester.pumpAndSettle();
      expect(
        container
            .read(discoverySettingsProvider)
            .requireValue
            .settings
            .favourites,
        ['ocean'],
      );
      expect(find.text('Open'), findsOneWidget);
    },
  );
  testWidgets(
    'eligible offers require disclosure, checks and confirmed follower publication',
    (tester) async {
      final dio = Dio();
      final writes = <RequestOptions>[];
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (request, handler) {
            if (request.method == 'POST') {
              writes.add(request);
              if (writes.length == 1) {
                handler.reject(
                  DioException(
                    requestOptions: request,
                    response: Response<Map<String, dynamic>>(
                      requestOptions: request,
                      statusCode: 422,
                      data: {'code': 'publication_checks_unavailable'},
                    ),
                  ),
                );
              } else {
                handler.resolve(
                  Response<Map<String, dynamic>>(
                    requestOptions: request,
                    statusCode: 201,
                    data: {
                      'id': 'offer',
                      'visibility': 'followers',
                      if (writes.length == 3) 'published': true,
                    },
                  ),
                );
              }
              return;
            }
            handler.resolve(
              Response<Map<String, dynamic>>(
                requestOptions: request,
                statusCode: 200,
                data: {
                  'account': {
                    'name': 'Sample',
                    'domain': 'sample.test',
                    'status': 'verified',
                  },
                  'canPromote': true,
                },
              ),
            );
          },
        ),
      );
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authStateProvider.overrideWith(
              (_) => FeedTestAuth(feedTestUser('member')),
            ),
            guestModeProvider.overrideWith((_) => false),
            jwtProvider.overrideWith((_) async => 'synthetic'),
            secureDioProvider.overrideWith((_) => dio),
            contentSubmissionPresentationEnabledProvider.overrideWithValue(
              true,
            ),
          ],
          child: const MaterialApp(home: CompanyScreen()),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Promotion · Sample'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'Offer terms');
      await tester.pump();
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNull,
      );
      await tester.tap(find.byType(Checkbox));
      await tester.pumpAndSettle();
      Future<void> publish() async {
        await tester.ensureVisible(find.text('Publish offer'));
        await tester.tap(find.text('Publish offer'));
        await tester.pumpAndSettle();
      }

      await publish();
      expect(writes.single.path, '/api/company/promotions');
      expect(writes.single.headers['Idempotency-Key'], isNotEmpty);
      expect(writes.single.data['declaredCreationMode'], 'human');
      expect(find.textContaining('Nothing was published'), findsOneWidget);
      expect(find.text('Offer terms'), findsOneWidget);
      await publish();
      expect(find.textContaining('Publication is unconfirmed'), findsOneWidget);
      expect(find.text('Offer terms'), findsOneWidget);
      await publish();
      final keys = writes.map((w) => w.headers['Idempotency-Key']).toList();
      expect(keys[1], isNot(keys[0]));
      expect(keys[2], keys[1]);
      expect(find.textContaining('published for followers'), findsOneWidget);
      expect(find.text('Offer terms'), findsNothing);
    },
  );
}
