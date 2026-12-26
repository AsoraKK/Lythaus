// ignore_for_file: public_member_api_docs
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';
import 'package:lythaus/features/moderation/application/community_review.dart';
import 'package:lythaus/ui/components/reading_pane.dart';
import 'package:lythaus/ui/screens/profile/reputation_ledger_screen.dart';

class CommunityReviewScreen extends ConsumerWidget {
  const CommunityReviewScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(feedReadSessionProvider);
    if (!session.isAuthenticated) {
      return const Center(child: Text('Sign in to see appeals.'));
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
          body: const TabBarView(
            children: [_CaseList(review: false), _CaseList(review: true)],
          ),
        ),
      ),
    );
  }
}

class _CaseList extends ConsumerWidget {
  const _CaseList({required this.review});
  final bool review;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = communityReviewListProvider(review);
    final state = ref.watch(provider);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(
          review
              ? 'Review the rule and the evidence. Each eligible member has one equal vote. Keep this material private.'
              : 'Your most recent decisions and appeals. Earlier notices remain in account activity.',
        ),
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
          error: (_, _) => [
            Text(
              review
                  ? 'Review is unavailable. You may be ineligible for current cases.'
                  : 'Your cases could not be loaded. Try refreshing.',
            ),
          ],
          data: (items) => items.isEmpty
              ? [Text(review ? 'No reviews available.' : 'No recent cases.')]
              : [
                  for (final item in items)
                    _CaseCard(key: ValueKey(item), item: item, review: review),
                ],
        ),
      ],
    );
  }
}

class _CaseCard extends ConsumerStatefulWidget {
  const _CaseCard({super.key, required this.item, required this.review});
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
              : (row['state'] as String).replaceAll('_', ' '),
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
            Text(row['evidence']['ruleContext'] as String),
            const Divider(),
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
                      onSelected: _saving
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
            if (eligible)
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
            if (row['restoration'] != null)
              Text(
                'Restoration · ${(row['restoration'] as String).replaceAll('_', ' ')}',
              ),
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
