import 'package:lythaus/screens/lock_screen.dart';
import 'package:lythaus/ui/screens/onboarding/onboarding_intro.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const policyLines = [
    'AI-generated or AI-edited images and videos cannot be posted.',
    'Disclose AI-written text. The limit is 249 characters.',
    'Posts may remain under review until publication checks are complete.',
    'You can appeal a mistaken authorship decision at any level.',
    'New accounts require an invitation code.',
  ];

  testWidgets('onboarding intro avoids authorship mode copy', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: OnboardingIntroScreen()));

    for (final line in policyLines) {
      expect(find.text(line), findsOneWidget);
    }
    expect(find.textContaining('Human-authored'), findsNothing);
    expect(find.textContaining('AI-assisted'), findsNothing);
  });

  testWidgets('first post lock screen avoids authorship mode copy', (
    tester,
  ) async {
    await tester.pumpWidget(
      const ProviderScope(child: MaterialApp(home: FirstPostLockScreen())),
    );

    for (final line in policyLines) {
      expect(find.text(line), findsOneWidget);
    }
    expect(find.textContaining('Human-authored'), findsNothing);
    expect(find.textContaining('AI-assisted'), findsNothing);
  });
}
