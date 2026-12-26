// ignore_for_file: public_member_api_docs
import 'dart:math' as math;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:lythaus/core/network/idempotency_key.dart';
import 'package:lythaus/features/auth/application/auth_session_revision.dart';
import 'package:lythaus/features/rewards/application/reward_providers.dart';
import 'package:lythaus/ui/components/reading_pane.dart';
import 'package:lythaus/ui/screens/rewards/partner_activity.dart';
import 'package:lythaus/ui/theme/spacing.dart';

typedef _Json = Map<String, dynamic>;
Iterable<_Json> _rows(dynamic rows) =>
    (rows as List<dynamic>? ?? []).whereType<_Json>();

class MemberBenefitsScreen extends ConsumerStatefulWidget {
  const MemberBenefitsScreen({super.key, this.annual = false});
  final bool annual;
  @override
  ConsumerState<MemberBenefitsScreen> createState() => _BenefitsState();
}

class _BenefitsState extends ConsumerState<MemberBenefitsScreen> {
  final int _currentYear = DateTime.now().toUtc().year;
  late int _year = _currentYear;
  bool _busy = false;
  final _keys = <String, String>{};

  Future<void> _select(_Json offer, int revision) async {
    final session = ref.read(authSessionRevisionProvider);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(offer['title'] as String),
        content: SingleChildScrollView(
          child: Text(
            "${offer['terms']}\n\n${offer['affiliateDisclosure']}\n\n${offer['consentDisclosure']}\n\nSelecting reserves a reward choice. Partner linking requires separate consent. Switching may be unavailable.",
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Accept terms and select'),
          ),
        ],
      ),
    );
    if (!mounted ||
        confirmed != true ||
        session != ref.read(authSessionRevisionProvider)) {
      return;
    }
    final id = offer['id'] as String;
    final terms = offer['termsVersion'] as String;
    final key = _keys.putIfAbsent(
      '$session:$revision:$id:$terms',
      () => IdempotencyKey.create('benefits.select'),
    );
    final provider = selectBenefitProvider((
      sessionRevision: session,
      variant: id,
      terms: terms,
      revision: revision,
      key: key,
    ));
    setState(() => _busy = true);
    ref.invalidate(provider);
    final sub = ref.listenManual(provider, (_, _) {});
    var message =
        'Choice saved. Partner redemption requires a separate confirmation.';
    try {
      await ref.read(provider.future);
    } catch (_) {
      message =
          'Could not confirm this choice. Check your updated benefits before retrying.';
    } finally {
      sub.close();
      if (mounted) {
        setState(() => _busy = false);
        if (session == ref.read(authSessionRevisionProvider)) {
          ref.invalidate(partnerBenefitsProvider);
          ref.invalidate(monthlyRewardsViewProvider);
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text(message)));
        }
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = widget.annual
        ? ref.watch(annualRewardsProvider(_year))
        : ref.watch(partnerBenefitsProvider);
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.annual ? 'Year in review' : 'Partner benefits'),
      ),
      body: ReadingPane(
        child: ListView(
          padding: const EdgeInsets.all(Spacing.lg),
          children: [
            if (widget.annual) ...[
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  IconButton(
                    onPressed: _year > 2026
                        ? () => setState(() => _year--)
                        : null,
                    tooltip: 'Previous year',
                    icon: const Icon(Icons.chevron_left),
                  ),
                  Text('$_year', style: Theme.of(context).textTheme.titleLarge),
                  IconButton(
                    onPressed: _year < _currentYear
                        ? () => setState(() => _year++)
                        : null,
                    tooltip: 'Next year',
                    icon: const Icon(Icons.chevron_right),
                  ),
                ],
              ),
              const Text(
                'Your private summary shows confirmed monthly levels and verified savings. It awards no annual points.',
              ),
            ] else
              const Text(
                'View available offers by membership and earned level. Selecting an offer leaves your reputation unchanged.',
              ),
            const SizedBox(height: Spacing.md),
            data.when(
              skipLoadingOnRefresh: false,
              loading: () => const LinearProgressIndicator(),
              error: (e, _) => Text(
                !widget.annual &&
                        e is DioException &&
                        e.response?.statusCode == 404
                    ? 'Partner offers are not open yet.'
                    : 'This information is temporarily unavailable.',
              ),
              data: (view) =>
                  widget.annual ? _yearSummary(view) : _catalogue(view),
            ),
            if (!widget.annual)
              PartnerActivity(
                key: ValueKey(ref.watch(authSessionRevisionProvider)),
                offers: _rows(data.valueOrNull?['offers']).toList(),
              ),
            TextButton(
              onPressed: _busy
                  ? null
                  : () {
                      if (widget.annual) {
                        ref.invalidate(annualRewardsProvider(_year));
                      } else {
                        ref.invalidate(partnerBenefitsProvider);
                        ref.invalidate(partnerActivityProvider);
                      }
                    },
              child: const Text('Refresh'),
            ),
          ],
        ),
      ),
    );
  }

  String _money(_Json amount) {
    final format = NumberFormat.currency(name: amount['currency'] as String);
    return format.format(
      (amount['savingMinor'] as int) / math.pow(10, format.decimalDigits ?? 2),
    );
  }

  Widget _yearSummary(_Json data) {
    final months = _rows(data['months']);
    final savings = _rows(data['savings']);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Verified savings',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        if (savings.isEmpty)
          const Text('No verified savings recorded for this year.'),
        for (final row in savings)
          Text(_money(row), style: Theme.of(context).textTheme.headlineSmall),
        const Divider(),
        Text(
          'Confirmed months',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        if (months.isEmpty) const Text('No confirmed monthly levels yet.'),
        for (final month in months)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(month['effectiveMonth'] as String),
            trailing: Text("Level ${month['level']}"),
          ),
      ],
    );
  }

  Widget _catalogue(_Json data) {
    final offers = _rows(data['offers']);
    if (data['state'] != 'ready') {
      return const Text('Available choices are pending confirmation.');
    }
    if (offers.isEmpty) {
      return const Text('No partner offers are available right now.');
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          "Eligible through Level ${data['level']}",
          style: Theme.of(context).textTheme.titleMedium,
        ),
        for (final offer in offers)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(Spacing.md),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    "${offer['partner']} · ${offer['title']}",
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  Text("Level ${offer['level']} · ${offer['regions']}"),
                  if (offer['discountBasisPoints'] case final int basis)
                    Text(
                      '${NumberFormat.decimalPercentPattern(decimalDigits: 2).format(basis / 10000)} discount on eligible charges',
                    ),
                  Text(offer['terms'] as String),
                  Text(
                    "Ends ${(offer['endsAt'] as String).split('T').first} UTC · Terms ${offer['termsVersion']}",
                  ),
                  const Divider(),
                  Text(offer['affiliateDisclosure'] as String),
                  Text(offer['consentDisclosure'] as String),
                  if (offer['status'] == 'selectable')
                    FilledButton(
                      onPressed: _busy
                          ? null
                          : () => _select(offer, data['revision'] as int),
                      child: const Text('Review and select'),
                    )
                  else
                    Text(switch (offer['status']) {
                      'selected' => 'Selected',
                      'included' => 'Included with your plan',
                      'locked' => 'Higher earned level required',
                      'dormant' => 'Previously selected · inactive',
                      'change_pending' => 'Changing this choice is unavailable',
                      _ => 'Eligibility pending',
                    }),
                ],
              ),
            ),
          ),
      ],
    );
  }
}
