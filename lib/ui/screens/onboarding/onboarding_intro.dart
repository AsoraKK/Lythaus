// ignore_for_file: public_member_api_docs

import 'package:flutter/material.dart';
import 'package:lythaus/design_system/widgets/lyth_brand.dart';

import 'package:lythaus/ui/theme/spacing.dart';

class OnboardingIntroScreen extends StatelessWidget {
  const OnboardingIntroScreen({super.key, this.onContinue});

  final VoidCallback? onContinue;

  @override
  Widget build(BuildContext context) {
    const policyLines = [
      'AI-generated or AI-edited images and videos cannot be posted.',
      'Disclose AI-written text. The limit is 249 characters.',
      'Posts may remain under review until publication checks are complete.',
      'You can appeal a mistaken authorship decision at any level.',
      'New accounts require an invitation code.',
    ];

    return Scaffold(
      body: SafeArea(
        child: LayoutBuilder(
          builder: (context, constraints) => SingleChildScrollView(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: constraints.maxHeight),
              child: IntrinsicHeight(
                child: Padding(
                  padding: const EdgeInsets.all(Spacing.lg),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Spacer(),
                      const LythBrand(),
                      const SizedBox(height: Spacing.lg),
                      Text(
                        'Welcome to Lythaus',
                        style: Theme.of(context).textTheme.displaySmall
                            ?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: Spacing.sm),
                      Text(
                        'People and their stories.',
                        style: Theme.of(context).textTheme.bodyLarge,
                      ),
                      const SizedBox(height: Spacing.lg),
                      Text(
                        'Before you post',
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: Spacing.sm),
                      ...policyLines.map(
                        (line) => Padding(
                          padding: const EdgeInsets.only(bottom: Spacing.xs),
                          child: Text(
                            line,
                            style: Theme.of(context).textTheme.bodyMedium,
                          ),
                        ),
                      ),
                      const Spacer(),
                      FilledButton(
                        onPressed:
                            onContinue ??
                            () => Navigator.of(context).maybePop(),
                        child: const Text('Continue'),
                      ),
                      const SizedBox(height: Spacing.md),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
