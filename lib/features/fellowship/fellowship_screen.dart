// ignore_for_file: public_member_api_docs

import 'dart:convert';
import 'dart:math' as math;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/core/network/idempotency_key.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/application/auth_session_revision.dart';
import 'package:lythaus/ui/components/reading_pane.dart';
import 'package:lythaus/ui/theme/spacing.dart';

typedef _Json = Map<String, dynamic>;

List<_Json> _items(dynamic list) =>
    (list as List<dynamic>?)?.whereType<_Json>().toList() ?? [];

final _read = FutureProvider.autoDispose.family<_Json, String>((
  ref,
  path,
) async {
  ref.watch(authSessionRevisionProvider);
  final session = ref.read(authSessionRevisionProvider.notifier);
  final cancel = CancelToken();
  final stop = session.cancelOnChange(cancel.cancel);
  ref.onDispose(stop);
  ref.onDispose(cancel.cancel);
  final signedIn = ref.watch(currentUserProvider) != null;
  final token = signedIn ? await ref.watch(jwtProvider.future) : null;
  if (cancel.isCancelled ||
      (signedIn || path == 'me') && (token == null || token.isEmpty)) {
    throw StateError('Session changed');
  }
  final response = await ref
      .watch(secureDioProvider)
      .get<_Json>(
        '/fellowship/$path',
        cancelToken: cancel,
        options: Options(
          headers: {if (token != null) 'Authorization': 'Bearer $token'},
        ),
      );
  if (cancel.isCancelled || response.data == null) {
    throw StateError('Session changed');
  }
  return response.data!;
});

class FellowshipReportScreen extends ConsumerWidget {
  const FellowshipReportScreen({super.key, required this.reportId});
  final String reportId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final valid = RegExp(
      r'^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    ).hasMatch(reportId);
    final path = 'reports/$reportId';
    return Scaffold(
      appBar: AppBar(title: const Text('Lythaus report')),
      body: ReadingPane(
        child: !valid
            ? const Center(child: Text('Report unavailable'))
            : ref
                  .watch(_read(path))
                  .when(
                    loading: () =>
                        const Center(child: CircularProgressIndicator()),
                    error: (_, _) => Center(
                      child: TextButton(
                        onPressed: () => ref.invalidate(_read(path)),
                        child: const Text('Report unavailable. Retry'),
                      ),
                    ),
                    data: (article) {
                      final title = article['title'] as String;
                      final name = (article['byline'] as String).trim();
                      final author = name.isEmpty ? 'Lythaus Fellow' : name;
                      final date = (article['publishedAt'] as String)
                          .split('T')
                          .first;
                      final version = article['version'];
                      final link = Uri.https(
                        'app.lythaus.co',
                        '/reports/$reportId',
                      );
                      final citation =
                          '$author. “$title”. Lythaus, $date, version $version. $link';
                      final type = Theme.of(context).textTheme;
                      return SelectionArea(
                        child: ListView(
                          padding: const EdgeInsets.all(Spacing.lg),
                          children: [
                            Text(title, style: type.headlineMedium),
                            const SizedBox(height: Spacing.sm),
                            Text(
                              '$author · ${article['specialty']} · Lythaus Fellow',
                              style: type.titleMedium,
                            ),
                            Text(
                              '$date · Version $version · Human-authored',
                              style: type.bodySmall,
                            ),
                            if (article['correction']
                                case final String correction)
                              Card(
                                child: Padding(
                                  padding: const EdgeInsets.all(Spacing.md),
                                  child: Text('Correction · $correction'),
                                ),
                              ),
                            const SizedBox(height: Spacing.lg),
                            Text(
                              article['article'] as String,
                              style: type.bodyLarge,
                            ),
                            const Divider(),
                            Text('How we know', style: type.titleLarge),
                            Text(article['method'] as String),
                            const SizedBox(height: Spacing.md),
                            Text('Sources', style: type.titleMedium),
                            for (final source in _items(article['sources']))
                              Text("${source['title']}\n${source['url']}\n"),
                            Text('Disclosures', style: type.titleMedium),
                            Text(article['disclosures'] as String),
                            const SizedBox(height: Spacing.lg),
                            OutlinedButton.icon(
                              onPressed: () async {
                                await Clipboard.setData(
                                  ClipboardData(text: citation),
                                );
                                if (context.mounted) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(
                                      content: Text('Citation copied'),
                                    ),
                                  );
                                }
                              },
                              icon: const Icon(Icons.content_copy),
                              label: const Text('Cite this report'),
                            ),
                          ],
                        ),
                      );
                    },
                  ),
      ),
    );
  }
}

class FellowshipScreen extends ConsumerWidget {
  const FellowshipScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final revision = ref.watch(authSessionRevisionProvider);
    final data = ref.watch(_read('me'));
    return Scaffold(
      appBar: AppBar(title: const Text('The Fellowship')),
      body: ReadingPane(
        child: ListView(
          padding: const EdgeInsets.all(Spacing.lg),
          children: [
            Text(
              'Professional recognition by peers',
              style: Theme.of(context).textTheme.headlineSmall,
            ),
            const SizedBox(height: Spacing.sm),
            const Text(
              'Journalists, specialists and artists can submit their work for review by people working in the same field. Every member can apply at any reputation level. Admission leaves your rewards and feed exposure unchanged.',
            ),
            const SizedBox(height: Spacing.md),
            data.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (error, _) => Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    error is DioException && error.response?.statusCode == 404
                        ? 'Applications are not open yet.'
                        : 'Your Fellowship details are unavailable.',
                  ),
                  TextButton(
                    onPressed: () => ref.invalidate(_read('me')),
                    child: const Text('Retry'),
                  ),
                ],
              ),
              data: (view) =>
                  _FellowshipHome(key: ValueKey(revision), view: view),
            ),
          ],
        ),
      ),
    );
  }
}

class _FellowshipHome extends ConsumerWidget {
  const _FellowshipHome({super.key, required this.view});
  final _Json view;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final application = view['application'] as _Json?;
    final statements = _items(view['statements']);
    final member = view['membership'] as _Json?;
    final fields = (view['specialties'] as List<dynamic>)
        .whereType<String>()
        .toList();
    final assignments = _items(view['assignments']);
    final active = member?['state'] == 'active';
    final type = Theme.of(context).textTheme;
    void open(_Task task, [_Json? item]) {
      final revision = ref.read(authSessionRevisionProvider);
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => _FormScreen(
            task: task,
            item: item,
            fields: fields,
            revision: revision,
          ),
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (statements.isNotEmpty) ...[
          Text('Private quarterly statements', style: type.titleMedium),
          const Text(
            'Amounts reflect original work (40%), quality (30%), constructive participation (20%) and peer support (10%). No further work, exclusivity or endorsement is required.',
          ),
          for (final statement in statements)
            Builder(
              builder: (context) {
                final currency = NumberFormat.currency(
                  name: statement['currency'] as String,
                );
                final value = currency.format(
                  (statement['amountMinor'] as int) /
                      math.pow(10, currency.decimalDigits ?? 2),
                );
                return ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text("${statement['period']} · $value"),
                  subtitle: Text(
                    "Private rank ${statement['rank']} · ${statement['reconciled'] == true ? 'Payment verified' : 'Allocation only'}",
                  ),
                );
              },
            ),
          const Divider(),
        ],
        if (active) ...[
          Text(
            "Lythaus Fellow · ${member?['specialty']}",
            style: type.titleLarge,
          ),
          const Text(
            'Reports remain private while publishing and safety checks are pending.',
          ),
          FilledButton(
            onPressed: () => open(_Task.report),
            child: const Text('Write a report'),
          ),
          for (final report in _items(view['reports']))
            Card(
              child: Padding(
                padding: const EdgeInsets.all(Spacing.md),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(report['title'] as String, style: type.titleMedium),
                    Text(
                      "Version ${report['version']} · ${report['released'] == true ? 'Released' : 'Held for checks'}",
                    ),
                    if (report['released'] == true)
                      Wrap(
                        children: [
                          TextButton(
                            onPressed: () => Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => FellowshipReportScreen(
                                  reportId: report['id'] as String,
                                ),
                              ),
                            ),
                            child: const Text('Read report'),
                          ),
                        ],
                      ),
                    TextButton(
                      onPressed: () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) =>
                              _OwnerSubmission(id: report['id'] as String),
                        ),
                      ),
                      child: Text(
                        report['released'] == true
                            ? 'Submit correction'
                            : 'View submission',
                      ),
                    ),
                  ],
                ),
              ),
            ),
        ] else if (member != null)
          const Text('Fellowship credentials are inactive.')
        else if (application?['state'] == 'submitted')
          Text(
            "${application?['specialty']} · ${application?['appeal'] == true ? 'Appeal' : 'Application'} awaiting specialist review.",
          )
        else ...[
          if (application?['state'] == 'declined') ...[
            Text('Application declined', style: type.titleMedium),
            for (final note
                in (application?['feedback'] as List<dynamic>? ?? [])
                    .whereType<String>())
              Text(note),
            if (application?['appeal'] != true)
              OutlinedButton(
                onPressed: () => open(_Task.appeal, application),
                child: const Text('Request a fresh review'),
              ),
          ],
          FilledButton(
            onPressed: fields.isEmpty ? null : () => open(_Task.apply),
            child: const Text('Apply to The Fellowship'),
          ),
        ],
        if (assignments.isNotEmpty) ...[
          const Divider(),
          Text('Your specialist reviews', style: type.titleLarge),
          for (final assignment in assignments)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(assignment['specialty'] as String),
              subtitle: Text(
                assignment['appealStatement'] == null
                    ? 'Application'
                    : 'Appeal',
              ),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => open(_Task.review, assignment),
            ),
        ],
        const SizedBox(height: Spacing.md),
        OutlinedButton(
          onPressed: () => ref.invalidate(_read('me')),
          child: const Text('Refresh status'),
        ),
      ],
    );
  }
}

enum _Task { apply, review, appeal, report, correction }

class _OwnerSubmission extends ConsumerWidget {
  const _OwnerSubmission({required this.id});
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final revision = ref.watch(authSessionRevisionProvider);
    final path = 'me/reports/$id';
    return ref
        .watch(_read(path))
        .when(
          loading: () => Scaffold(
            appBar: AppBar(),
            body: const Center(child: CircularProgressIndicator()),
          ),
          error: (_, _) => Scaffold(
            appBar: AppBar(),
            body: Center(
              child: TextButton(
                onPressed: () => ref.invalidate(_read(path)),
                child: const Text('Submission unavailable. Retry'),
              ),
            ),
          ),
          data: (item) {
            if (item['released'] == true) {
              return _FormScreen(
                key: ValueKey(revision),
                task: _Task.correction,
                item: item,
                fields: const [],
                revision: revision,
              );
            }
            return Scaffold(
              appBar: AppBar(title: const Text('Private submission')),
              body: ReadingPane(
                child: SelectionArea(
                  child: ListView(
                    padding: const EdgeInsets.all(Spacing.lg),
                    children: [
                      Text(
                        item['title'] as String,
                        style: Theme.of(context).textTheme.headlineSmall,
                      ),
                      Text("Version ${item['version']} · Held for checks"),
                      if (item['correction'] case final String correction)
                        Text('Correction · $correction'),
                      const Divider(),
                      Text(item['article'] as String),
                      const Divider(),
                      Text(
                        "How we know\n${item['method']}\n\nDisclosures\n${item['disclosures']}",
                      ),
                      for (final sample in _items(item['sources']))
                        Text("\n${sample['title']}\n${sample['url']}"),
                    ],
                  ),
                ),
              ),
            );
          },
        );
  }
}

class _FormScreen extends ConsumerStatefulWidget {
  const _FormScreen({
    super.key,
    required this.task,
    required this.item,
    required this.fields,
    required this.revision,
  });
  final _Task task;
  final _Json? item;
  final List<String> fields;
  final int revision;
  @override
  ConsumerState<_FormScreen> createState() => _FormState();
}

class _FormState extends ConsumerState<_FormScreen> {
  final _form = GlobalKey<FormState>();
  final Map<String, String> _values = {};
  String? _field;
  int _links = 1;
  bool _confirmed = false;
  bool _busy = false;
  String? _error;
  String? _payload;
  String? _key;
  final _cancel = CancelToken();
  @override
  void initState() {
    super.initState();
    if (widget.task == _Task.correction) {
      final item = widget.item!;
      for (final name in ['title', 'article', 'method', 'disclosures']) {
        _values[name] = item[name] as String;
      }
      final sources = _items(item['sources']);
      _links = sources.length;
      for (int i = 0; i < _links; i++) {
        _values['label$i'] = sources[i]['title'] as String;
        _values['url$i'] = sources[i]['url'] as String;
      }
    }
  }

  @override
  void dispose() {
    _cancel.cancel();
    super.dispose();
  }

  Widget _input(
    String name,
    String label,
    int max, {
    int lines = 1,
    bool url = false,
  }) => Padding(
    padding: const EdgeInsets.only(top: Spacing.sm),
    child: TextFormField(
      key: ValueKey(name),
      initialValue: _values[name],
      decoration: InputDecoration(labelText: label, alignLabelWithHint: true),
      minLines: lines,
      maxLines: lines == 1 ? 1 : null,
      maxLength: max,
      keyboardType: url
          ? TextInputType.url
          : lines == 1
          ? TextInputType.text
          : TextInputType.multiline,
      onChanged: (value) => _values[name] = value.trim(),
      validator: (value) {
        if (value == null || value.trim().isEmpty) {
          return 'Please complete this field.';
        }
        if (url) {
          final address = Uri.tryParse(value.trim());
          if (address == null ||
              address.scheme != 'https' ||
              address.host.isEmpty ||
              address.userInfo.isNotEmpty) {
            return 'Enter a public HTTPS address.';
          }
        }
        return null;
      },
    ),
  );

  Future<void> _send([String? outcome]) async {
    if (_busy || outcome != 'recuse' && !_form.currentState!.validate()) {
      return;
    }
    final session = ref.read(authSessionRevisionProvider.notifier);
    if (session.revision != widget.revision) {
      return;
    }
    final id = widget.item?['id'];
    final links = [
      for (int i = 0; i < _links; i++)
        {'title': _values['label$i'], 'url': _values['url$i']},
    ];
    final (path, data) = switch (widget.task) {
      _Task.apply => (
        'applications',
        <String, dynamic>{'specialty': _field, 'samples': links},
      ),
      _Task.appeal => (
        'applications/$id/appeal',
        <String, dynamic>{'statement': _values['statement']},
      ),
      _Task.review => (
        'applications/$id/review',
        <String, dynamic>{
          'outcome': outcome,
          if (outcome != 'recuse') ...{
            'reason': _values['reason'],
            'independent': _confirmed,
          },
        },
      ),
      _Task.report || _Task.correction => (
        id == null ? 'reports' : 'reports/$id/corrections',
        <String, dynamic>{
          'humanAuthored': _confirmed,
          'sources': links,
          for (final name in ['title', 'article', 'method', 'disclosures'])
            name: _values[name],
          if (id != null) ...{
            'previousVersion': widget.item?['version'],
            'correction': _values['correction'],
          },
        },
      ),
    };
    setState(() {
      _busy = true;
      _error = null;
    });
    final stop = session.cancelOnChange(_cancel.cancel);
    try {
      final token = await ref.read(jwtProvider.future);
      if (!mounted ||
          session.revision != widget.revision ||
          _cancel.isCancelled) {
        return;
      }
      if (token == null || token.isEmpty) {
        throw StateError('Sign in again');
      }
      final payload = jsonEncode(data);
      if (_payload != payload) {
        _key = IdempotencyKey.create('fellowship');
        _payload = payload;
      }
      await ref
          .read(secureDioProvider)
          .post<void>(
            '/fellowship/$path',
            data: data,
            cancelToken: _cancel,
            options: Options(
              headers: {
                'Authorization': 'Bearer $token',
                'Idempotency-Key': _key,
              },
            ),
          );
      if (!mounted || session.revision != widget.revision) {
        return;
      }
      ref.invalidate(_read('me'));
      if (widget.task == _Task.correction) {
        ref.invalidate(_read('me/reports/$id'));
      }
      Navigator.of(context).pop();
    } catch (_) {
      if (mounted) {
        setState(
          () => _error =
              'Unable to confirm submission. Check your details or refresh your status before trying again.',
        );
      }
    } finally {
      stop();
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (ref.watch(authSessionRevisionProvider) != widget.revision) {
      return Scaffold(
        appBar: AppBar(),
        body: const Center(
          child: Text('Your session changed. Return to your profile.'),
        ),
      );
    }
    final task = widget.task;
    final heading = switch (task) {
      _Task.apply => 'Apply to The Fellowship',
      _Task.review => 'Specialist review',
      _Task.appeal => 'Appeal the decision',
      _Task.report => 'Write a report',
      _Task.correction => 'Submit a correction',
    };
    final reporting = task == _Task.report || task == _Task.correction;
    return Scaffold(
      appBar: AppBar(title: Text(heading)),
      body: ReadingPane(
        child: AbsorbPointer(
          absorbing: _busy,
          child: Form(
            key: _form,
            child: ListView(
              padding: const EdgeInsets.all(Spacing.lg),
              children: [
                if (task == _Task.apply) ...[
                  const Text(
                    'Use public samples that show your own work. Independent specialists will see these links. Do not include private sources or contact details.',
                  ),
                  DropdownButtonFormField<String>(
                    decoration: const InputDecoration(
                      labelText: 'Field of practice',
                    ),
                    isExpanded: true,
                    items: [
                      for (final field in widget.fields)
                        DropdownMenuItem(value: field, child: Text(field)),
                    ],
                    onChanged: (field) => setState(() => _field = field),
                    validator: (value) =>
                        value == null ? 'Choose your field.' : null,
                  ),
                ],
                if (task == _Task.appeal) ...[
                  const Text(
                    'A fresh panel will consider the same portfolio. Explain what you would like them to reconsider.',
                  ),
                  _input('statement', 'Appeal statement', 1200, lines: 5),
                ],
                if (task == _Task.review) ...[
                  Text(
                    widget.item!['specialty'] as String,
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  const Text(
                    'Assess the originality, professional methods and supporting evidence. Recuse yourself if you have a conflict of interest.',
                  ),
                  if (widget.item?['appealStatement']
                      case final String statement)
                    Text(statement),
                  for (final sample in _items(widget.item?['samples']))
                    SelectableText("${sample['title']}\n${sample['url']}\n"),
                  _input(
                    'reason',
                    'Reasons shared with the applicant',
                    1000,
                    lines: 4,
                  ),
                ],
                if (reporting) ...[
                  const Text(
                    'Submit a complete, human-authored report. Include only public evidence. Do not expose confidential sources. Publication remains subject to safety checks.',
                  ),
                  if (task == _Task.correction)
                    _input(
                      'correction',
                      'Describe the correction',
                      1200,
                      lines: 2,
                    ),
                  _input('title', 'Headline', 180),
                  _input('article', 'Report', 50000, lines: 8),
                  _input('method', 'How we know', 2000, lines: 3),
                  _input(
                    'disclosures',
                    'Disclosures or “None”',
                    1000,
                    lines: 2,
                  ),
                ],
                if (reporting || task == _Task.apply) ...[
                  for (int i = 0; i < _links; i++) ...[
                    _input(
                      'label$i',
                      "${reporting ? 'Source' : 'Work sample'} ${i + 1}",
                      180,
                    ),
                    _input('url$i', 'Public HTTPS link', 1024, url: true),
                  ],
                  Wrap(
                    children: [
                      if (_links < (reporting ? 12 : 5))
                        TextButton(
                          onPressed: () => setState(() => _links++),
                          child: const Text('Add another link'),
                        ),
                      if (_links > 1)
                        TextButton(
                          onPressed: () => setState(() => _links--),
                          child: const Text('Remove last link'),
                        ),
                    ],
                  ),
                ],
                if (reporting || task == _Task.review)
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    value: _confirmed,
                    onChanged: (value) =>
                        setState(() => _confirmed = value == true),
                    title: Text(
                      reporting
                          ? 'I wrote this report myself without generative AI.'
                          : 'I am independent of the applicant.',
                    ),
                  ),
                if (_error != null) Text(_error!),
                if (_busy) const LinearProgressIndicator(),
                if (task == _Task.review) ...[
                  FilledButton(
                    onPressed: _confirmed ? () => _send('accept') : null,
                    child: const Text('Recommend admission'),
                  ),
                  OutlinedButton(
                    onPressed: _confirmed ? () => _send('decline') : null,
                    child: const Text('Recommend declining'),
                  ),
                  TextButton(
                    onPressed: () => _send('recuse'),
                    child: const Text('Recuse myself'),
                  ),
                ] else
                  FilledButton(
                    onPressed: reporting && !_confirmed ? null : () => _send(),
                    child: Text(
                      reporting ? 'Submit for checks' : 'Submit for review',
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
