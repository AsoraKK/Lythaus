// ignore_for_file: public_member_api_docs
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/core/network/idempotency_key.dart';
import 'package:lythaus/features/feed/application/content_mutation.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';
import 'package:lythaus/features/feed/presentation/content_submission_gate.dart';

final companyStatusProvider = FutureProvider.autoDispose<Map<String, dynamic>>((
  ref,
) async {
  final session = ref.watch(feedReadSessionProvider);
  if (!session.isAuthenticated) throw StateError('Sign in required');
  final token = await session.readToken();
  session.requireCurrent();
  final response = await ref
      .read(secureDioProvider)
      .get<Map<String, dynamic>>(
        '/api/company',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
  session.requireCurrent();
  return (response.data!['data'] ?? response.data!) as Map<String, dynamic>;
});

class CompanyScreen extends ConsumerWidget {
  const CompanyScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(feedReadSessionProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Company account')),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 600),
            child: !session.isAuthenticated
                ? const Text('Sign in to manage a company.')
                : ref
                      .watch(companyStatusProvider)
                      .when(
                        loading: () =>
                            const Center(child: CircularProgressIndicator()),
                        error: (_, _) => Center(
                          child: TextButton(
                            onPressed: () =>
                                ref.invalidate(companyStatusProvider),
                            child: const Text(
                              'Couldn’t load your company. Retry',
                            ),
                          ),
                        ),
                        data: (data) => _CompanyForm(
                          key: ObjectKey(session),
                          account: data['account'] as Map<String, dynamic>?,
                          canPromote: data['canPromote'] == true,
                        ),
                      ),
          ),
        ),
      ),
    );
  }
}

class _CompanyForm extends ConsumerStatefulWidget {
  const _CompanyForm({
    required super.key,
    required this.account,
    required this.canPromote,
  });
  final Map<String, dynamic>? account;
  final bool canPromote;
  @override
  ConsumerState<_CompanyForm> createState() => _CompanyFormState();
}

class _CompanyFormState extends ConsumerState<_CompanyForm> {
  final name = TextEditingController(),
      domain = TextEditingController(),
      offer = TextEditingController();
  String? retryKey, message;
  bool human = false, busy = false;
  @override
  void dispose() {
    name.dispose();
    domain.dispose();
    offer.dispose();
    super.dispose();
  }

  Future<void> _submit({required bool promotion}) async {
    if (busy) return;
    final session = ref.read(feedReadSessionProvider);
    if (!session.isAuthenticated) return;
    if (!promotion &&
        (name.text.trim().length < 2 ||
            !domain.text.contains('.') ||
            domain.text.contains('/'))) {
      setState(
        () => message =
            'Enter the company name and its website domain, such as example.org.',
      );
      return;
    }
    if (promotion &&
        (!widget.canPromote ||
            !ref.read(contentSubmissionPresentationEnabledProvider) ||
            !human ||
            offer.text.trim().isEmpty)) {
      return;
    }
    setState(() {
      busy = true;
      message = null;
    });
    try {
      final token = await session.readToken();
      session.requireCurrent();
      if (!mounted) return;
      final response = await ref
          .read(secureDioProvider)
          .post<Map<String, dynamic>>(
            promotion ? '/api/company/promotions' : '/api/company',
            data: promotion
                ? {
                    'body': offer.text.trim(),
                    'declaredCreationMode': 'human',
                    'geoScope': 'none',
                  }
                : {'name': name.text.trim(), 'domain': domain.text.trim()},
            options: Options(
              headers: {
                'Authorization': 'Bearer $token',
                if (promotion)
                  'Idempotency-Key': retryKey ??= IdempotencyKey.create(
                    'company-promotion',
                  ),
              },
            ),
          );
      if (!mounted || !session.isCurrent) return;
      if (!promotion) {
        ref.invalidate(companyStatusProvider);
        return;
      }
      final post = contentResponsePayload(response.data);
      if (response.statusCode != 201 ||
          post['published'] != true ||
          post['visibility'] != 'followers' ||
          post['id'] is! String ||
          (post['id'] as String).isEmpty) {
        throw const ContentMutationFailure(
          'Publication is unconfirmed. Retry to check this offer.',
        );
      }
      offer.clear();
      human = false;
      retryKey = null;
      message = 'Your offer was published for followers who opt in.';
    } catch (error) {
      if (mounted && session.isCurrent) {
        if (promotion) {
          final failure = contentMutationFailure(error);
          message = failure.message;
          if (!failure.uncertain) retryKey = null;
        } else {
          message =
              'Couldn’t confirm submission. Check your details and try again.';
        }
      }
    } finally {
      if (mounted && session.isCurrent) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final account = widget.account;
    final theme = Theme.of(context).textTheme;
    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        Text(
          account?['name'] as String? ?? 'Represent a company',
          style: theme.headlineSmall,
        ),
        const SizedBox(height: 12),
        const Text(
          'Verified companies at Level 5 may share labelled offers with followers who choose to see them. Companies cannot buy reach or influence reporting.',
        ),
        const SizedBox(height: 18),
        if (account != null) ...[
          Text(account['domain'] as String, style: theme.titleMedium),
          Text(switch (account['status']) {
            'pending' => 'Awaiting verification',
            'verified' =>
              widget.canPromote
                  ? 'Verified · Level 5'
                  : 'Verified · Level 5 required for offers',
            'declined' => 'Declined. You can revise your details and reapply.',
            _ => 'Company access suspended',
          }),
          TextButton(
            onPressed: busy
                ? null
                : () => ref.invalidate(companyStatusProvider),
            child: const Text('Refresh status'),
          ),
        ],
        if (account == null || account['status'] == 'declined') ...[
          TextField(
            controller: name,
            enabled: !busy,
            maxLength: 100,
            decoration: const InputDecoration(labelText: 'Company name'),
          ),
          TextField(
            controller: domain,
            enabled: !busy,
            keyboardType: TextInputType.url,
            autocorrect: false,
            maxLength: 180,
            decoration: const InputDecoration(
              labelText: 'Website domain',
              hintText: 'example.org',
            ),
          ),
          FilledButton(
            onPressed: busy ? null : () => _submit(promotion: false),
            child: const Text('Request verification'),
          ),
        ] else if (widget.canPromote &&
            ref.watch(contentSubmissionPresentationEnabledProvider)) ...[
          const Divider(),
          Text('Promotion · ${account['name']}', style: theme.titleMedium),
          TextField(
            controller: offer,
            enabled: !busy,
            minLines: 4,
            maxLines: 10,
            maxLength: 800,
            onChanged: (_) => setState(() => retryKey = null),
            decoration: const InputDecoration(
              labelText: 'Offer and conditions',
            ),
          ),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            value: human,
            onChanged: busy ? null : (v) => setState(() => human = v == true),
            title: const Text(
              'I wrote this offer and am authorised to share it.',
            ),
          ),
          FilledButton(
            onPressed: busy || !human || offer.text.trim().isEmpty
                ? null
                : () => _submit(promotion: true),
            child: const Text('Publish offer'),
          ),
        ],
        if (busy) const LinearProgressIndicator(),
        if (message != null)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Semantics(liveRegion: true, child: Text(message!)),
          ),
      ],
    );
  }
}
