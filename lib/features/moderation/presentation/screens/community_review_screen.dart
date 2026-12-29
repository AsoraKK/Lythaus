// ignore_for_file: public_member_api_docs
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';
import 'package:lythaus/features/moderation/application/community_review.dart';
import 'package:lythaus/ui/components/reading_pane.dart';
import 'package:lythaus/ui/screens/profile/reputation_ledger_screen.dart';

class CommunityReviewScreen extends ConsumerWidget {
  const CommunityReviewScreen({super.key, this.initialCaseId});
  final String? initialCaseId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(feedReadSessionProvider);
    if (!session.isAuthenticated) {
      return const Center(child: Text('Sign in to see appeals.'));
    }
    if (memberAppealsEnabled && !communityReviewEnabled) {
      return ReadingPane(
        child: Scaffold(
          key: ValueKey(session),
          appBar: AppBar(title: const Text('Appeals')),
          body: _CaseList(review: false, initialCaseId: initialCaseId),
        ),
      );
    }
    return ReadingPane(
      child: DefaultTabController(
        key: ValueKey(session),
        length: 2,
        child: Scaffold(
          appBar: AppBar(
            title: const Text('Appeals'),
            actions: [
              IconButton(
                tooltip: 'View account activity',
                icon: const Icon(Icons.history),
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => const ReputationLedgerScreen(),
                  ),
                ),
              ),
            ],
            bottom: const TabBar(
              tabs: [
                Tab(text: 'My cases'),
                Tab(text: 'Review cases'),
              ],
            ),
          ),
          body: TabBarView(
            children: [
              _CaseList(review: false, initialCaseId: initialCaseId),
              const _CaseList(review: true),
            ],
          ),
        ),
      ),
    );
  }
}

class _CaseList extends ConsumerWidget {
  const _CaseList({required this.review, this.initialCaseId});
  final String? initialCaseId;
  final bool review;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = communityReviewListProvider(review);
    final state = ref.watch(provider);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(
          review ? 'Private peer review' : 'Your decisions and appeals',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 6),
        Text(
          review
              ? 'Eligible members at Levels 3, 4 and 5 each have one equal '
                    'vote. Keep the excerpt private. Judge the rule and the '
                    'evidence, even when you disagree with the author.'
              : 'You can challenge an incorrect AI flag at any reputation '
                    'level. Open an eligible decision to explain how you made '
                    'the work. Find earlier notices in account activity.',
        ),
        if (review) ...[
          const SizedBox(height: 8),
          Text(
            'Trial points may apply to valid final votes on either side. '
            'If you have a conflict or lack evidence, say so.',
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ],
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: state.isLoading ? null : () => ref.invalidate(provider),
            icon: const Icon(Icons.refresh),
            label: const Text('Refresh cases'),
          ),
        ),
        ...state.when<List<Widget>>(
          skipLoadingOnRefresh: false,
          loading: () => [const LinearProgressIndicator()],
          error: (error, _) => [
            if (review &&
                error is DioException &&
                error.response?.statusCode == 403)
              const Text(
                'This account cannot review cases right now. You can still '
                'appeal your own decisions in My cases.',
              )
            else
              Text(
                review
                    ? 'Couldn’t load the review feed. Try refreshing.'
                    : 'Your cases could not be loaded. Try refreshing.',
              ),
          ],
          data: (items) {
            final focus = initialCaseId;
            final ordered = [
              if (focus != null) ...items.where((e) => e['caseId'] == focus),
              ...items.where((e) => focus == null || e['caseId'] != focus),
            ];
            return [
              if (focus != null && !items.any((e) => e['caseId'] == focus))
                const Text(
                  'That decision is not listed. Check account activity for '
                  'its current status before appealing.',
                )
              else if (items.isEmpty)
                Text(review ? 'No reviews available.' : 'No recent cases.'),
              for (final item in ordered)
                _CaseCard(
                  key: ValueKey(item),
                  item: item,
                  review: review,
                  initiallyExpanded: focus != null && item['caseId'] == focus,
                ),
            ];
          },
        ),
      ],
    );
  }
}

String _caseStatus(ReviewData row) => switch (row['state']) {
  'eligible' => 'Available to appeal',
  'submitted' when memberAppealsEnabled && !communityReviewEnabled =>
    'Appeal received · Awaiting screening',
  'submitted' => 'Submitted for screening',
  'triaged' => 'Screening complete',
  'open' => 'Peer review in progress',
  'extended' => 'More time for peer review',
  'closing' => 'Checking the outcome',
  'restricted_review' => 'Private specialist review',
  'resolved_allow' => 'Appeal successful',
  'resolved_retain' => 'Original decision stands',
  'unresolved' => 'Further review needed',
  'withdrawn' => 'Appeal withdrawn',
  _ => 'Check account activity',
};

const _publicationHold =
    'Your appeal succeeded. Publication checks still apply. '
    'The work remains private.';

String? _caseNote(ReviewData row) => switch (row['restoration']) {
  'publication_rule_hold' => _publicationHold,
  'independent_hold' => 'A separate restriction still applies.',
  'content_changed_or_deleted' => 'The original work changed or was deleted.',
  'restored' => 'The original contribution was restored.',
  _ => null,
};

class _CaseCard extends ConsumerStatefulWidget {
  const _CaseCard({
    super.key,
    required this.item,
    required this.review,
    required this.initiallyExpanded,
  });

  final bool initiallyExpanded;
  final ReviewData item;
  final bool review;

  @override
  ConsumerState<_CaseCard> createState() => _CaseCardState();
}

class _CaseCardState extends ConsumerState<_CaseCard> {
  String _statement = '';
  ReviewChoice? _choice;
  bool _confirmed = false;
  bool _saving = false;
  bool _unknown = false;

  Future<void> _save() async {
    if (_saving || _unknown || !_confirmed) return;
    final service = ref.read(communityReviewServiceProvider);
    final session = ref.read(feedReadSessionProvider);
    final item = widget.item;
    setState(() => _saving = true);
    try {
      if (widget.review) {
        await service.ballot(session, item, _choice!);
      } else if (item['state'] == 'eligible') {
        await service.appeal(session, item, _statement);
      } else {
        await service.withdraw(session, item['appealId'] as String);
      }
      if (!mounted || !session.isCurrent) return;
      ref.invalidate(communityReviewListProvider(widget.review));
    } catch (_) {
      if (!mounted || !session.isCurrent) return;
      setState(() {
        _saving = false;
        _unknown = true;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final row = widget.item;
    final review = widget.review;
    final eligible = row['state'] == 'eligible';
    final canWithdraw =
        !review &&
        (!memberAppealsEnabled || communityReviewEnabled) &&
        const {
          'submitted',
          'open',
          'extended',
          'restricted_review',
        }.contains(row['state']);
    final previous = row['ownBallot']?['choice'];
    final canAct = review ? previous == null : eligible || canWithdraw;
    final recorded = DateTime.tryParse(
      (review ? row['closesAt'] : row['recordedAt']) as String,
    )?.toLocal();
    final local = MaterialLocalizations.of(context);
    final description = recorded == null
        ? ''
        : '${local.formatMediumDate(recorded)} · ${local.formatTimeOfDay(TimeOfDay.fromDateTime(recorded))}';
    final ready =
        !(_saving || _unknown) &&
        _confirmed &&
        (review ? _choice != null : !eligible || _statement.trim().isNotEmpty);
    return Card(
      child: ExpansionTile(
        initiallyExpanded: widget.initiallyExpanded,
        title: Text(
          review
              ? 'Review by $description'
              : '${row['contentType'] == 'post' ? 'Post' : 'Comment'} · $description',
        ),
        subtitle: Text(
          review
              ? previous == null
                    ? 'Awaiting your review'
                    : 'Response recorded'
              : _caseStatus(row),
        ),
        childrenPadding: const EdgeInsets.all(16),
        expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (review) ...[
            Text(
              row['question'] as String,
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 12),
            Text('Rule', style: Theme.of(context).textTheme.labelLarge),
            Text(row['evidence']['ruleContext'] as String),
            const Divider(),
            Text(
              'Screened excerpt',
              style: Theme.of(context).textTheme.labelLarge,
            ),
            Text(row['evidence']['preview'] as String),
            const Divider(),
            if (previous == null)
              Wrap(
                spacing: 8,
                children: [
                  for (final option in ReviewChoice.values)
                    ChoiceChip(
                      label: Text(option.label),
                      selected: _choice == option,
                      onSelected: _saving || _unknown
                          ? null
                          : (_) => setState(() {
                              _choice = option;
                              _confirmed = false;
                            }),
                    ),
                ],
              )
            else
              for (final item in ReviewChoice.values)
                if (item.code == previous)
                  Text('Your response · ${item.label}'),
          ] else ...[
            Text('Case ${row['caseId']}'),
            if (eligible) ...[
              const SizedBox(height: 12),
              const Text(
                memberAppealsEnabled && !communityReviewEnabled
                    ? 'The authorship check flagged this text as possibly '
                          'AI-written. Your appeal stays private while it '
                          'awaits screening. No points were deducted.'
                    : 'For standard appeals, eligible peers see a screened excerpt '
                          'and the rule. Sensitive cases stay restricted. A successful '
                          'appeal does not bypass other publication checks.',
              ),
              const SizedBox(height: 12),
              TextField(
                enabled: !_saving && !_unknown,
                maxLength: 2000,
                maxLines: 5,
                minLines: 2,
                decoration: const InputDecoration(
                  labelText: 'Why should the decision change?',
                  helperText:
                      'Keep confidential sources and identifying details private.',
                  helperMaxLines: 3,
                ),
                onChanged: (value) => setState(() {
                  _statement = value;
                  _confirmed = false;
                }),
              ),
            ],
            if (_caseNote(row) case final note?) Text(note),
          ],
          if (canAct) ...[
            CheckboxListTile(
              value: _confirmed,
              onChanged: _saving || _unknown
                  ? null
                  : (checked) => setState(() => _confirmed = checked == true),
              title: Text(
                review
                    ? 'I reviewed the context and confirm my response.'
                    : eligible
                    ? 'I confirm this appeal.'
                    : 'I wish to withdraw this appeal.',
              ),
            ),
            if (_unknown)
              const Text(
                'Change unconfirmed. Refresh cases to check the current status.',
              ),
            FilledButton(
              onPressed: ready ? _save : null,
              child: Text(
                review
                    ? 'Submit response'
                    : eligible
                    ? 'Submit appeal'
                    : 'Withdraw appeal',
              ),
            ),
          ],
        ],
      ),
    );
  }
}
