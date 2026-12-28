import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/state/models/feed_models.dart';
import 'package:lythaus/state/providers/feed_providers.dart';
import 'package:lythaus/ui/components/filter_modal.dart';

void main() {
  testWidgets(
    'filter choices update the draft and save trimmed non-empty refinements',
    (tester) async {
      tester.view.physicalSize = const Size(1100, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final container = ProviderContainer();
      addTearDown(container.dispose);
      CustomFeedDraft? saved;
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            home: Scaffold(
              body: FilterModal(
                onNext: () => saved = container.read(customFeedDraftProvider),
              ),
            ),
          ),
        ),
      );
      for (final label in ['Images', 'Following', 'Set as home feed']) {
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
      }
      for (final (i, text) in [
        '  city, ,science,',
        'politics,',
        '  author',
        'other , , brand',
      ].indexed) {
        await tester.enterText(find.byType(TextField).at(i), text);
      }
      expect(saved, isNull);
      await tester.tap(find.text('Save refinements'));
      await tester.pumpAndSettle();
      expect(saved!.contentType, ContentType.image);
      expect(saved!.sorting, SortingRule.following);
      expect(saved!.setAsHome, isTrue);
      expect(saved!.refinements.includeKeywords, ['city', 'science']);
      expect(saved!.refinements.excludeKeywords, ['politics']);
      expect(saved!.refinements.includeAccounts, ['author']);
      expect(saved!.refinements.excludeAccounts, ['other', 'brand']);
    },
  );
}
