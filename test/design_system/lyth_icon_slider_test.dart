import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:lythaus/design_system/components/lyth_icon.dart';
import 'package:lythaus/design_system/components/lyth_icon_button.dart';
import 'package:lythaus/design_system/components/lyth_slider.dart';
import 'package:lythaus/design_system/index.dart';

void main() {
  Widget wrap(Widget child) {
    return MaterialApp(
      theme: LythausTheme.light(),
      home: Scaffold(body: Center(child: child)),
    );
  }

  for (final themeMode in [ThemeMode.light, ThemeMode.dark]) {
    testWidgets('semantic icons use the active $themeMode palette and size', (
      tester,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: LythausTheme.light(),
          darkTheme: LythausTheme.dark(),
          themeMode: themeMode,
          home: const Scaffold(
            body: Row(
              children: [
                LythIcon.primary(Icons.person, size: LythIconSize.small),
                LythIcon.error(Icons.error),
                LythIcon.muted(Icons.settings, size: LythIconSize.large),
                LythIcon(
                  Icons.link,
                  color: Colors.amber,
                  size: LythIconSize.xlarge,
                ),
              ],
            ),
          ),
        ),
      );
      final scheme = Theme.of(tester.element(find.byType(Row))).colorScheme;
      final icons = tester.widgetList<Icon>(find.byType(Icon));
      expect(icons.map((i) => i.size), [16, 24, 32, 48]);
      expect(icons.map((i) => i.color), [
        scheme.primary,
        scheme.error,
        scheme.onSurface,
        Colors.amber,
      ]);
    });
    for (final variant in ['plain', 'outlined', 'filled']) {
      testWidgets('$themeMode $variant icon keyboard focus has contrast', (
        tester,
      ) async {
        void activate() {}
        final button = switch (variant) {
          'filled' => LythIconButton.filled(
            icon: Icons.star,
            onPressed: activate,
          ),
          'outlined' => LythIconButton.outlined(
            icon: Icons.star,
            onPressed: activate,
          ),
          _ => LythIconButton(icon: Icons.star, onPressed: activate),
        };
        await tester.pumpWidget(
          MaterialApp(
            theme: LythausTheme.light(),
            darkTheme: LythausTheme.dark(),
            themeMode: themeMode,
            home: Scaffold(body: Center(child: button)),
          ),
        );
        await tester.sendKeyEvent(LogicalKeyboardKey.tab);
        await tester.pumpAndSettle();
        final control = find.byType(IconButton);
        final theme = Theme.of(tester.element(control));
        final material = tester.widget<Material>(
          find.descendant(of: control, matching: find.byType(Material)),
        );
        final side = (material.shape! as OutlinedBorder).side;
        final fill = Color.alphaBlend(
          material.color ?? Colors.transparent,
          theme.colorScheme.surface,
        );
        final ink = tester.widget<InkWell>(
          find.descendant(of: control, matching: find.byType(InkWell)),
        );
        final focusedFill = Color.alphaBlend(
          ink.overlayColor?.resolve({WidgetState.focused}) ??
              Colors.transparent,
          fill,
        );
        final glyph = IconTheme.of(
          tester.element(find.byIcon(Icons.star)),
        ).color!;
        expect(side.width, 2);
        for (final background in [fill, focusedFill]) {
          expect(
            LythColorSchemes.contrastRatio(side.color, background),
            greaterThanOrEqualTo(3),
          );
          expect(
            LythColorSchemes.contrastRatio(glyph, background),
            greaterThanOrEqualTo(3),
          );
        }
      });
    }
  }

  for (final outlined in [false, true]) {
    for (final enabled in [false, true]) {
      testWidgets('icon variant $outlined supports keyboard when $enabled', (
        tester,
      ) async {
        var activations = 0;
        void activate() => activations++;
        await tester.pumpWidget(
          wrap(
            outlined
                ? LythIconButton.outlined(
                    icon: Icons.bookmark_outline,
                    tooltip: 'Save post',
                    onPressed: enabled ? activate : null,
                  )
                : LythIconButton.filled(
                    icon: Icons.bookmark_outline,
                    tooltip: 'Save post',
                    onPressed: enabled ? activate : null,
                  ),
          ),
        );
        await tester.pumpAndSettle();
        final button = find.byType(IconButton);
        expect(find.byTooltip('Save post'), findsOneWidget);
        expect(tester.getSize(button).width, greaterThanOrEqualTo(48));
        expect(tester.getSize(button).height, greaterThanOrEqualTo(48));
        await tester.sendKeyEvent(LogicalKeyboardKey.tab);
        await tester.pumpAndSettle();
        await tester.sendKeyEvent(LogicalKeyboardKey.space);
        await tester.pumpAndSettle();
        expect(activations, enabled ? 1 : 0);
      });
    }
  }

  testWidgets('LythIconButton shows tooltip and reacts to taps', (
    tester,
  ) async {
    var triggered = false;
    await tester.pumpWidget(
      wrap(
        LythIconButton(
          icon: Icons.star,
          tooltip: 'Favorite',
          onPressed: () => triggered = true,
        ),
      ),
    );

    await tester.pumpAndSettle();
    final tooltip = tester.widget<Tooltip>(find.byType(Tooltip));
    expect(tooltip.message, 'Favorite');
    await tester.tap(find.byType(IconButton));
    expect(triggered, isTrue);
  });

  testWidgets('LythIconButton disabled renders null onPressed', (tester) async {
    await tester.pumpWidget(
      wrap(LythIconButton(icon: Icons.close, onPressed: () {}, disabled: true)),
    );

    await tester.pumpAndSettle();
    final button = tester.widget<IconButton>(find.byType(IconButton));
    expect(button.onPressed, isNull);
  });

  testWidgets('LythSlider displays label and updates value', (tester) async {
    double sliderValue = 20;
    await tester.pumpWidget(
      wrap(
        StatefulBuilder(
          builder: (context, setState) {
            return LythSlider(
              value: sliderValue,
              min: 0,
              max: 100,
              divisions: 10,
              label: 'Volume',
              onChanged: (value) => setState(() => sliderValue = value),
            );
          },
        ),
      ),
    );

    await tester.pumpAndSettle();
    expect(find.text('Volume'), findsOneWidget);
    expect(find.text('20'), findsOneWidget);

    final slider = tester.widget<Slider>(find.byType(Slider));
    slider.onChanged?.call(40);
    await tester.pumpAndSettle();
    expect(sliderValue, 40);
    expect(find.text('40'), findsOneWidget);
  });

  testWidgets('LythRangeSlider shows range label and triggers onChanged', (
    tester,
  ) async {
    var range = const RangeValues(10, 40);
    await tester.pumpWidget(
      wrap(
        StatefulBuilder(
          builder: (context, setState) {
            return LythRangeSlider(
              values: range,
              min: 0,
              max: 100,
              label: 'Range',
              onChanged: (values) => setState(() => range = values),
            );
          },
        ),
      ),
    );

    await tester.pumpAndSettle();
    expect(find.text('Range'), findsOneWidget);
    expect(find.text('10 - 40'), findsOneWidget);

    final rangeSlider = tester.widget<RangeSlider>(find.byType(RangeSlider));
    rangeSlider.onChanged?.call(const RangeValues(20, 60));
    await tester.pumpAndSettle();
    expect(range.start, 20);
    expect(range.end, 60);
    expect(find.text('20 - 60'), findsOneWidget);
  });
}
