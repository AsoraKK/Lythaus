import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/design_system/theme/lyth_theme.dart';
import 'package:lythaus/state/models/feed_models.dart';
import 'package:lythaus/ui/components/editorial_action_bar.dart';
import 'package:lythaus/ui/components/feed_card.dart';
import 'package:lythaus/ui/components/feed_navigation_rail.dart';
import 'package:lythaus/ui/components/lythaus_top_bar.dart';
import 'package:lythaus/ui/components/trust_strip_row.dart';
import 'package:lythaus/ui/screens/home/discover_feed.dart';

const _feed = FeedModel(
  id: 'discover',
  name: 'Discover',
  type: FeedType.discover,
  contentFilters: ContentFilters(allowedTypes: {ContentType.mixed}),
  sorting: SortingRule.newest,
  refinements: FeedRefinements(),
  subscriptionLevelRequired: 0,
);

FeedItem _post(String id, String body) => FeedItem(
  id: id,
  feedId: 'discover',
  author: 'Fixture reader',
  title: 'Everyday',
  contentType: ContentType.text,
  body: body,
  publishedAt: DateTime.utc(2026, 10, 2, 8),
  tags: const ['community'],
);

final _shortPosts = [
  _post(
    'short-1',
    'A quiet morning walk, and a little more time to notice the city.',
  ),
  _post(
    'short-2',
    'The library has a new reading corner. A lovely place to pause.',
  ),
  _post('short-3', 'Good spaces give people enough room to read and respond.'),
];

void _viewport(WidgetTester tester, Size size) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

Future<void> _render(
  WidgetTester tester, {
  required ThemeData theme,
  required Widget body,
  double textScale = 1,
  bool shell = false,
}) {
  return tester.pumpWidget(
    ProviderScope(
      child: MaterialApp(
        theme: theme,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: TextScaler.linear(textScale),
            disableAnimations: true,
          ),
          child: child!,
        ),
        home: Scaffold(
          appBar: shell
              ? const LythausTopBar(title: 'Feeds', useWordmark: true)
              : null,
          body: shell
              ? Column(
                  children: [
                    FeedNavigationRail(
                      ids: const ['discover'],
                      labels: const ['Discovery'],
                      selectedId: 'discover',
                      onSelect: (_) {},
                    ),
                    Expanded(child: body),
                  ],
                )
              : body,
          bottomNavigationBar: shell
              ? EditorialActionBar(
                  onCreate: () {},
                  onSearch: () {},
                  onMenu: () {},
                )
              : null,
        ),
      ),
    ),
  );
}

void main() {
  testWidgets('the full timeline separates a restriction from an open appeal', (
    tester,
  ) async {
    var taps = 0;
    await _render(
      tester,
      theme: LythausTheme.light(),
      body: TrustStripRow(
        summary: const FeedTrustSummary(
          trustStatus: 'pending_review',
          timeline: FeedTrustTimeline(moderation: 'actioned', appeal: 'open'),
          hasAppeal: true,
        ),
        onTap: () => taps++,
      ),
    );
    expect(find.text('Moderation: actioned'), findsOneWidget);
    expect(find.text('pending review'), findsOneWidget);
    await tester.tap(find.text('Appeal: open'));
    expect(taps, 1);
  });
  testWidgets(
    'compact disclosure retains its leading content and keyboard target',
    (tester) async {
      await _render(
        tester,
        theme: LythausTheme.light(),
        body: TrustStripRow(
          compact: true,
          leading: const Text('Author'),
          summary: const FeedTrustSummary(),
          onTap: () {},
        ),
      );
      final details = find.text('Trust details');
      expect(
        tester.getCenter(find.text('Author')).dx,
        lessThan(tester.getCenter(details).dx),
      );
      await tester.tap(details);
      await tester.pumpAndSettle();
      expect(find.text('Author'), findsOneWidget);
      expect(find.byIcon(Icons.expand_less), findsOneWidget);
    },
  );

  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() async {
    final fonts = FontLoader('Manrope');
    for (final weight in [
      'Regular',
      'Medium',
      'SemiBold',
      'Bold',
      'ExtraBold',
    ]) {
      fonts.addFont(rootBundle.load('assets/fonts/Manrope-$weight.ttf'));
    }
    await fonts.load();
    await (FontLoader(
      'MaterialIcons',
    )..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'))).load();
  });

  for (final brightness in Brightness.values) {
    final theme = brightness == Brightness.light
        ? LythausTheme.light()
        : LythausTheme.dark();

    for (final height in [844.0, 900.0]) {
      testWidgets('$brightness fits an interactive short post at 390x$height', (
        tester,
      ) async {
        _viewport(tester, Size(390, height));
        await _render(
          tester,
          theme: theme,
          shell: true,
          body: DiscoverFeed(feed: _feed, items: [_shortPosts.first]),
        );
        await tester.pumpAndSettle();

        final navigationTop = tester
            .getTopLeft(find.byType(EditorialActionBar))
            .dy;
        expect(
          tester.getBottomLeft(find.byType(FeedCard).first).dy,
          lessThanOrEqualTo(navigationTop),
        );
        for (final post in [_shortPosts.first]) {
          expect(find.text(post.body).hitTestable(), findsOneWidget);
        }
        expect(find.text('Authorship: Under review'), findsNothing);
        expect(find.text('Discovery'), findsOneWidget);
        for (final button in find.byType(TextButton).evaluate()) {
          final size = tester.getSize(find.byWidget(button.widget));
          expect(size.height, greaterThanOrEqualTo(48));
          expect(size.width, greaterThanOrEqualTo(48));
        }
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('$brightness long excerpts expand to their full text', (
      tester,
    ) async {
      _viewport(tester, const Size(390, 900));
      final longBody = List.filled(
        8,
        'Good spaces give people enough room to read and respond.',
      ).join(' ');
      await _render(
        tester,
        theme: theme,
        body: ListView(
          children: [
            FeedCard(item: _shortPosts.first),
            FeedCard(item: _post('long', longBody)),
          ],
        ),
      );
      await tester.pumpAndSettle();
      expect(
        tester.getSize(find.byType(FeedCard).at(1)).height,
        greaterThan(tester.getSize(find.byType(FeedCard).first).height),
      );
      expect(tester.widget<Text>(find.text(longBody)).maxLines, 6);
      await tester.ensureVisible(find.text('See more'));
      await tester.tap(find.text('See more'));
      await tester.pumpAndSettle();
      expect(tester.widget<Text>(find.text(longBody)).maxLines, isNull);
      expect(tester.takeException(), isNull);
    });

    for (final scale in [1.0, 2.0]) {
      testWidgets(
        '$brightness trust details work at 320px and ${scale}x text',
        (tester) async {
          _viewport(tester, const Size(320, 900));
          var historyOpens = 0;
          await _render(
            tester,
            theme: theme,
            textScale: scale,
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: TrustStripRow(
                summary: const FeedTrustSummary(),
                onTap: () => historyOpens++,
                compact: true,
              ),
            ),
          );
          await tester.pumpAndSettle();
          final details = find.widgetWithText(TextButton, 'Trust details');
          expect(find.text('Authorship: Under review'), findsNothing);
          expect(tester.getSize(details).height, greaterThanOrEqualTo(48));
          expect(find.text('Created: complete'), findsNothing);
          expect(
            tester
                .getSemantics(find.bySemanticsLabel('Trust details').first)
                .getSemanticsData()
                .flagsCollection
                .isExpanded
                .toBoolOrNull(),
            isFalse,
          );

          await tester.sendKeyEvent(LogicalKeyboardKey.tab);
          await tester.pump();
          expect(FocusManager.instance.primaryFocus?.hasFocus, isTrue);
          await tester.sendKeyEvent(LogicalKeyboardKey.enter);
          await tester.pumpAndSettle();
          expect(find.text('Created: complete'), findsNothing);
          expect(
            find.textContaining('does not independently verify authorship'),
            findsNothing,
          );
          expect(find.text('Media checked: none'), findsNothing);
          expect(find.text('Moderation: none'), findsNothing);
          expect(find.text('No extra signals'), findsNothing);
          expect(find.textContaining('authenticity verified'), findsNothing);
          expect(historyOpens, 0);
          final history = find.widgetWithText(
            TextButton,
            'View content history',
          );
          await tester.ensureVisible(history);
          expect(tester.getSize(history).height, greaterThanOrEqualTo(48));
          await tester.tap(find.bySemanticsLabel('View content history'));
          await tester.pumpAndSettle();
          expect(historyOpens, 1);
          await tester.tap(details);
          await tester.pumpAndSettle();
          expect(find.text('Created: complete'), findsNothing);
          expect(find.text('Authorship: Under review'), findsNothing);
          expect(tester.takeException(), isNull);
        },
      );

      testWidgets('$brightness full feed wraps at 320px and ${scale}x text', (
        tester,
      ) async {
        _viewport(tester, const Size(320, 900));
        await _render(
          tester,
          theme: theme,
          textScale: scale,
          body: DiscoverFeed(feed: _feed, items: _shortPosts),
        );
        await tester.pumpAndSettle();
        final first = find.byType(FeedCard).first;
        expect(tester.getSize(first).width, lessThanOrEqualTo(320));
        expect(find.text(_shortPosts.first.body), findsOneWidget);
        final actions = find.byTooltip('Post actions').first;
        await tester.ensureVisible(actions);
        await tester.tap(actions);
        await tester.pumpAndSettle();
        expect(find.text('Post details'), findsOneWidget);
        expect(find.text('Created: complete'), findsNothing);
        expect(find.text('Authorship: Under review'), findsNothing);
        expect(tester.takeException(), isNull);
      });
    }
  }

  testWidgets('keyboard focus opens a post and shows a visible focus border', (
    tester,
  ) async {
    _viewport(tester, const Size(390, 844));
    final theme = LythausTheme.light();
    var postOpens = 0;
    await _render(
      tester,
      theme: theme,
      body: FeedCard(item: _shortPosts.first, onTap: () => postOpens++),
    );
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pump();
    final surface = tester.widget<Material>(
      find
          .ancestor(
            of: find.text(_shortPosts.first.body),
            matching: find.byType(Material),
          )
          .first,
    );
    final shape = surface.shape! as RoundedRectangleBorder;
    expect(shape.side.color, theme.colorScheme.primary);
    expect(shape.side.width, 2);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(postOpens, 1);
    expect(find.text('Created: complete'), findsNothing);
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pump();
    final parentSurface = tester.widget<Material>(
      find
          .ancestor(
            of: find.text(_shortPosts.first.body),
            matching: find.byType(Material),
          )
          .first,
    );
    expect((parentSurface.shape! as RoundedRectangleBorder).side.color.a, 0);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(find.text('Created: complete'), findsNothing);
    expect(find.text('Post details'), findsOneWidget);
    expect(postOpens, 1);
    expect(tester.takeException(), isNull);
  });

  for (final entry in {
    'under_appeal': 'Appeal in progress',
    'actioned': 'Content restricted',
    'pending_review': 'Review pending',
  }.entries) {
    testWidgets('keeps supplied ${entry.key} state visible before expansion', (
      tester,
    ) async {
      await _render(
        tester,
        theme: LythausTheme.light(),
        body: TrustStripRow(
          compact: true,
          summary: FeedTrustSummary(
            trustStatus: entry.key,
            timeline: FeedTrustTimeline(
              moderation: entry.key == 'pending_review'
                  ? 'pending_review'
                  : 'warn',
              appeal: 'open',
            ),
            hasAppeal: true,
          ),
          onTap: () {},
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text(entry.value).hitTestable(), findsOneWidget);
      expect(find.text('Moderation: warn'), findsNothing);
      expect(find.text('Appeal: open'), findsNothing);
      expect(find.text('Created: complete'), findsNothing);
      expect(find.text('No extra signals'), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }
}
