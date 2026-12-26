// ignore_for_file: public_member_api_docs

import 'package:flutter/material.dart';
import 'package:lythaus/features/moderation/application/community_review.dart';
import 'package:lythaus/features/moderation/presentation/screens/community_review_screen.dart';
import 'package:lythaus/ui/components/reading_pane.dart';

import 'package:lythaus/ui/screens/profile/reputation_ledger_screen.dart';

/// Legacy accounts retain the activity view until community review is available.
class AppealHistoryScreen extends StatelessWidget {
  const AppealHistoryScreen({super.key, this.embedded = false});
  final bool embedded;

  @override
  Widget build(BuildContext context) {
    if (communityReviewEnabled) return const CommunityReviewScreen();
    return ReadingPane(
      child: Scaffold(
        appBar: embedded ? null : AppBar(title: const Text('Appeals')),
        body: Center(
          child: SingleChildScrollView(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Semantics(
                liveRegion: true,
                label: 'Appeal records are available in account activity',
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.gavel_outlined, size: 48),
                    const SizedBox(height: 16),
                    Text(
                      'Appeal records live in account activity',
                      style: Theme.of(context).textTheme.titleMedium,
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      'Lythaus records appeal state and outcomes. New appeals are '
                      'available only from an eligible resolved moderation case.',
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 16),
                    FilledButton.icon(
                      onPressed: () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => const ReputationLedgerScreen(),
                        ),
                      ),
                      icon: const Icon(Icons.history_outlined),
                      label: const Text('View account activity'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
