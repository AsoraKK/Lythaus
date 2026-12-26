// ignore_for_file: public_member_api_docs
import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/application/auth_session_revision.dart';
import 'package:lythaus/features/rewards/application/reward_providers.dart';
import 'package:lythaus/ui/theme/spacing.dart';
import 'package:uuid/uuid.dart';

typedef _Entry = Map<String, dynamic>;

class PartnerActivity extends ConsumerStatefulWidget {
  const PartnerActivity({super.key, required this.offers});
  final List<Map<String, dynamic>> offers;
  @override
  ConsumerState<PartnerActivity> createState() => _PartnerState();
}

class _PartnerState extends ConsumerState<PartnerActivity>
    with WidgetsBindingObserver {
  final Map<String, String> _pendingKeys = {};
  final _cancel = CancelToken();
  Timer? _expiry;
  String? _code;
  String? _message;
  bool _busy = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _cancel.cancel();
    _expiry?.cancel();
    _code = null;
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed && _code != null) {
      _clearCode();
    }
  }

  void _clearCode() {
    _expiry?.cancel();
    if (mounted) {
      setState(() => _code = null);
    }
  }

  Future<void> _command(_Entry data) async {
    if (_busy) {
      return;
    }
    _clearCode();
    final session = ref.read(authSessionRevisionProvider.notifier);
    final revision = session.revision;
    final stop = session.cancelOnChange(_cancel.cancel);
    final scope = "${data['action']}:${data['consentId'] ?? data['variantId']}";
    final key = _pendingKeys.putIfAbsent(scope, () => const Uuid().v7());
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      final token = await ref.read(jwtProvider.future);
      if (!mounted || session.revision != revision || _cancel.isCancelled) {
        return;
      }
      if (token == null || token.isEmpty) {
        throw StateError('Session expired');
      }
      final result =
          (await ref
                  .read(secureDioProvider)
                  .post<_Entry>(
                    '/rewards/me/partner-links',
                    data: data,
                    cancelToken: _cancel,
                    options: Options(
                      headers: {
                        'Authorization': 'Bearer $token',
                        'Idempotency-Key': key,
                      },
                      extra: {
                        IdempotencyRetryInterceptor
                                .disableAutomaticRetryExtraKey:
                            true,
                      },
                    ),
                  ))
              .data;
      if (!mounted || session.revision != revision || result == null) {
        return;
      }
      _pendingKeys.remove(scope);
      if (result['state'] == 'issued') {
        final expires = DateTime.parse(result['expiresAt'] as String);
        final remaining = expires.difference(DateTime.now());
        if (remaining.inSeconds < 1 || remaining.inSeconds > 900) {
          throw StateError('Code expired');
        }
        _code = result['token'] as String;
        _expiry = Timer(remaining, _clearCode);
      }
      _message = switch (result['state']) {
        'linked' => 'Partner account linked.',
        'revoked' => 'Consent withdrawn.',
        'issued' =>
          'Show this single-use code to the partner. Check your receipt after they verify it.',
        'expired' => 'This code has expired.',
        'consumed' => 'The partner already verified this code.',
        _ => 'Unable to confirm this request. Check your account details.',
      };
      ref.invalidate(partnerActivityProvider);
    } on DioException catch (error) {
      if (error.response != null) {
        _pendingKeys.remove(scope);
      }
      _message = 'Could not confirm the request. Refresh to check its status.';
    } catch (_) {
      _message = 'Unable to retrieve the current claim status.';
    } finally {
      stop();
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _link(_Entry offer, int revision) async {
    final session = ref.read(authSessionRevisionProvider);
    final invitation = await showDialog<String>(
      context: context,
      builder: (context) => _LinkDialog(offer: offer, revision: session),
    );
    if (!mounted ||
        invitation == null ||
        ref.read(authSessionRevisionProvider) != session) {
      return;
    }
    await _command({
      'action': 'link',
      'variantId': offer['id'],
      'termsVersion': offer['termsVersion'],
      'invitationToken': invitation,
      'expectedRevision': revision,
      'agree': true,
    });
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(partnerActivityProvider);
    final type = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (_busy) const LinearProgressIndicator(),
        if (_message != null) Text(_message!),
        if (_code != null) ...[
          Text(_code!, style: type.titleLarge),
          TextButton(
            onPressed: _clearCode,
            child: const Text('Hide claim code'),
          ),
        ],
        state.when(
          loading: () => const SizedBox.shrink(),
          error: (error, _) =>
              error is DioException && error.response?.statusCode == 404
              ? const SizedBox.shrink()
              : const Text(
                  'Your partner connections are temporarily unavailable.',
                ),
          data: (data) {
            final enabled = data['claimsEnabled'] == true;
            final links = (data['links'] as List<dynamic>).whereType<_Entry>();
            final receipts = (data['receipts'] as List<dynamic>)
                .whereType<_Entry>();
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Divider(),
                Text('Partner connections', style: type.titleMedium),
                if (!enabled)
                  const Text('New links and claims are currently unavailable.'),
                for (final link in links.where((row) => row['active'] == true))
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(Spacing.md),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            "${link['partner'] ?? 'Partner'} · ${link['title'] ?? 'Previous offer'}",
                          ),
                          if (link['disclosure'] case final String notice)
                            Text(notice),
                          if (enabled &&
                              widget.offers.any(
                                (o) =>
                                    o['id'] == link['variantId'] &&
                                    _eligible(o),
                              ))
                            FilledButton(
                              onPressed: _busy
                                  ? null
                                  : () => _command({
                                      'action': 'claim',
                                      'variantId': link['variantId'],
                                      'consentId': link['id'],
                                    }),
                              child: const Text('Get single-use code'),
                            ),
                          OutlinedButton(
                            onPressed: _busy
                                ? null
                                : () => _command({
                                    'action': 'revoke',
                                    'consentId': link['id'],
                                  }),
                            child: const Text('Withdraw consent'),
                          ),
                        ],
                      ),
                    ),
                  ),
                if (enabled)
                  for (final offer in widget.offers.where(_eligible))
                    if (!links.any(
                      (l) =>
                          l['variantId'] == offer['id'] && l['active'] == true,
                    ))
                      OutlinedButton(
                        onPressed: _busy
                            ? null
                            : () => _link(
                                offer,
                                links
                                            .where(
                                              (l) =>
                                                  l['variantId'] == offer['id'],
                                            )
                                            .firstOrNull?['revision']
                                        as int? ??
                                    0,
                              ),
                        child: Text(
                          "Link ${offer['partner']} · ${offer['title']}",
                        ),
                      ),
                const Divider(),
                Text('Verified redemptions', style: type.titleMedium),
                if (receipts.isEmpty)
                  const Text('No verified partner redemptions yet.'),
                for (final receipt in receipts)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                      "${receipt['partner'] ?? 'Partner'} · ${receipt['title'] ?? 'Previous offer'}",
                    ),
                    subtitle: Text(
                      "${(receipt['fulfilledAt'] as String).split('T').first} · ${receipt['method'] == 'invoice' ? 'Verified invoice' : 'Code accepted'}",
                    ),
                  ),
              ],
            );
          },
        ),
      ],
    );
  }

  bool _eligible(_Entry offer) =>
      offer['status'] == 'selected' || offer['status'] == 'included';
}

class _LinkDialog extends ConsumerStatefulWidget {
  const _LinkDialog({required this.offer, required this.revision});
  final _Entry offer;
  final int revision;
  @override
  ConsumerState<_LinkDialog> createState() => _LinkState();
}

class _LinkState extends ConsumerState<_LinkDialog> {
  String _token = '';
  bool _agree = false;
  @override
  Widget build(BuildContext context) {
    if (ref.watch(authSessionRevisionProvider) != widget.revision) {
      return const AlertDialog(title: Text('Your session changed.'));
    }
    final offer = widget.offer;
    return AlertDialog(
      title: Text("Link ${offer['partner']}"),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              "${offer['title']}\n${offer['consentDisclosure']}\n\nThe partner can check your linked email and eligible reward level. Withdraw consent at any time.",
            ),
            TextField(
              obscureText: true,
              enableSuggestions: false,
              autocorrect: false,
              maxLength: 100,
              decoration: const InputDecoration(
                labelText: 'Partner invitation code',
              ),
              onChanged: (value) => setState(() => _token = value.trim()),
            ),
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              value: _agree,
              onChanged: (v) => setState(() => _agree = v == true),
              title: const Text('I agree to this partner connection.'),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _agree && _token.length >= 32
              ? () => Navigator.of(context).pop(_token)
              : null,
          child: const Text('Link account'),
        ),
      ],
    );
  }
}
