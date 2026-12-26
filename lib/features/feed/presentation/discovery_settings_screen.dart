// ignore_for_file: public_member_api_docs
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/features/feed/application/discovery_settings.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';

import 'package:lythaus/state/providers/feed_providers.dart';

Future<void> openDiscoverySettings(BuildContext context) =>
    Navigator.of(context).push<void>(
      MaterialPageRoute<void>(builder: (_) => const DiscoverySettingsScreen()),
    );

class DiscoverySettingsScreen extends ConsumerWidget {
  const DiscoverySettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(feedReadSessionProvider);
    final value = ref.watch(discoverySettingsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Personalise Discovery')),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 680),
            child: value.when(
              skipLoadingOnRefresh: false,
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (_, _) => Center(
                child: TextButton(
                  onPressed: () => ref.invalidate(discoverySettingsProvider),
                  child: const Text('Couldn’t load your settings. Retry'),
                ),
              ),
              data: (device) => _PreferencesForm(
                key: ObjectKey(session),
                device: device,
                member: session.isAuthenticated,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _PreferencesForm extends ConsumerStatefulWidget {
  const _PreferencesForm({
    super.key,
    required this.device,
    required this.member,
  });
  final DiscoveryDeviceState device;
  final bool member;
  @override
  ConsumerState<_PreferencesForm> createState() => _PreferencesFormState();
}

class _PreferencesFormState extends ConsumerState<_PreferencesForm> {
  late DiscoverySettings draft = widget.device.settings;
  bool busy = false;
  bool preview = false;
  String? error;
  bool conflict = false;
  int reset = 0;

  Future<void> _run(
    Future<void> Function(DiscoveryController) operation, {
    bool close = false,
  }) async {
    if (busy) return;
    final session = ref.read(feedReadSessionProvider);
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await operation(ref.read(discoverySettingsProvider.notifier));
      if (!mounted || !session.isCurrent) return;
      if (close) {
        ref.invalidate(liveFeedStateProvider);
        Navigator.of(context).pop();
      }
    } catch (failure) {
      if (mounted && session.isCurrent) {
        setState(() {
          conflict =
              failure is DioException && failure.response?.statusCode == 409;
          error = conflict
              ? 'Another device changed your settings. Reloading will discard this draft.'
              : 'Couldn’t save. Check your connection or device storage and retry.';
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void _save() {
    FocusScope.of(context).unfocus();
    if (draft.mode == DiscoveryMode.strict && draft.interests.isEmpty) {
      setState(
        () =>
            error = 'Choose at least one subject for selected interests only.',
      );
      return;
    }
    if (draft.interests.any(draft.excluded.contains)) {
      setState(
        () => error =
            'Remove subjects that appear in both interests and exclusions.',
      );
      return;
    }
    _run((c) => c.save(draft), close: true);
  }

  void _set(String field, Object value) => setState(() {
    draft = draft.withField(field, value);
    if (field == 'interests') {
      draft = draft.withField(
        'favourites',
        draft.favourites.where(draft.interests.contains).toList(),
      );
    }
    error = null;
  });

  void _toggle(String key, List<String> list, String name) {
    final next = List.of(list);
    if (!next.remove(name)) {
      if (next.length >= 40) {
        setState(() => error = 'Choose up to 40 entries per list.');
        return;
      }
      next.add(name);
    }
    _set(key, next);
  }

  Widget _heading(String title, [String? help]) => Padding(
    padding: const EdgeInsets.only(top: 24, bottom: 10),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: Theme.of(context).textTheme.titleLarge),
        if (help != null)
          Padding(padding: const EdgeInsets.only(top: 5), child: Text(help)),
      ],
    ),
  );

  Widget _terms(
    String field,
    String label,
    List<String> values, {
    bool stars = false,
  }) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      if (values.isNotEmpty)
        Wrap(
          spacing: 8,
          runSpacing: 4,
          children: [
            for (final term in values)
              InputChip(
                showCheckmark: false,
                avatar: stars
                    ? Icon(
                        draft.favourites.contains(term)
                            ? Icons.star_rounded
                            : Icons.star_outline_rounded,
                        size: 19,
                      )
                    : null,
                selected: stars && draft.favourites.contains(term),
                label: Text(term, overflow: TextOverflow.ellipsis),
                onPressed: stars
                    ? () => _toggle('favourites', draft.favourites, term)
                    : null,
                deleteButtonTooltipMessage: 'Remove $term',
                onDeleted: () => _toggle(field, values, term),
              ),
          ],
        ),
      _TermInput(
        key: ValueKey('$reset-$field'),
        label: label,
        onAdd: (term) {
          if (!values.contains(term)) _toggle(field, values, term);
        },
      ),
    ],
  );

  @override
  Widget build(BuildContext context) {
    final device = widget.device;
    final scheme = Theme.of(context).colorScheme;
    final suggestions = device.suggestions
        .where(
          (s) => !draft.interests.contains(s) && !draft.excluded.contains(s),
        )
        .take(8);
    return Column(
      children: [
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
            children: [
              Text(
                'Choose what you want to read',
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              const SizedBox(height: 6),
              Text(
                !widget.member
                    ? 'Your choices apply to this guest session.'
                    : discoverySyncEnabled
                    ? 'Your interests sync with your account. Search suggestions stay on this device.'
                    : 'Your choices apply to posts loaded on this device.',
              ),
              _heading(
                'My interests',
                'Add a subject or keyword. Tap its star to give it priority.',
              ),
              _terms(
                'interests',
                'Add an interest',
                draft.interests,
                stars: true,
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 7,
                children: [
                  for (final name in [
                    'science',
                    'arts',
                    'local news',
                    'photography',
                    'technology',
                    'nature',
                  ])
                    if (!draft.interests.contains(name) &&
                        !draft.excluded.contains(name))
                      ActionChip(
                        avatar: const Icon(Icons.add, size: 16),
                        label: Text(name),
                        onPressed: () =>
                            _toggle('interests', draft.interests, name),
                      ),
                ],
              ),
              if (widget.member) ...[
                _heading(
                  'Frequent searches',
                  'Only terms you add become interests. History changes take effect immediately.',
                ),
                SwitchListTile.adaptive(
                  contentPadding: EdgeInsets.zero,
                  value: device.remember,
                  title: const Text('Remember searches on this device'),
                  subtitle: const Text('Turning this off clears suggestions.'),
                  onChanged: busy ? null : (v) => _run((c) => c.remember(v)),
                ),
                if (device.remember && suggestions.isNotEmpty)
                  Wrap(
                    spacing: 8,
                    children: [
                      for (final t in suggestions)
                        InputChip(
                          avatar: const Icon(Icons.add, size: 16),
                          label: Text(t),
                          onPressed: () =>
                              _toggle('interests', draft.interests, t),
                          onDeleted: () => _run((c) => c.dismiss(t)),
                        ),
                    ],
                  ),
                if (device.counts.isNotEmpty)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton(
                      onPressed: busy ? null : () => _run((c) => c.dismiss()),
                      child: const Text('Clear search suggestions'),
                    ),
                  ),
              ],
              _heading('Order and variety'),
              RadioGroup<DiscoveryMode>(
                groupValue: draft.mode,
                onChanged: (m) {
                  if (m != null) _set('mode', m.name);
                },
                child: const Column(
                  children: [
                    RadioListTile(
                      contentPadding: EdgeInsets.zero,
                      value: DiscoveryMode.balanced,
                      title: Text('Balanced'),
                      subtitle: Text(
                        'Prioritise your subjects and include new discoveries.',
                      ),
                    ),
                    RadioListTile(
                      contentPadding: EdgeInsets.zero,
                      value: DiscoveryMode.strict,
                      title: Text('Selected interests only'),
                    ),
                    RadioListTile(
                      contentPadding: EdgeInsets.zero,
                      value: DiscoveryMode.newest,
                      title: Text('Newest first'),
                      subtitle: Text('Keep your exclusions and filters.'),
                    ),
                  ],
                ),
              ),
              _heading(
                'Exclude from Discovery',
                'These choices take priority over your interests.',
              ),
              _terms('excluded', 'Hide a word or phrase', draft.excluded),
              _terms(
                'hiddenAuthors',
                'Hide an account by handle',
                draft.hiddenAuthors,
              ),
              _heading(
                'Region and language',
                'Leave empty for worldwide coverage in all languages. Filtered results require matching information.',
              ),
              _terms('regions', 'Region code, e.g. ZA or GB', draft.regions),
              _terms(
                'languages',
                'Language code, e.g. en or fr',
                draft.languages,
              ),
              _heading('Formats', 'Leave empty for all formats.'),
              Wrap(
                spacing: 8,
                children: [
                  for (final e in const {
                    'text': 'Posts',
                    'article': 'Articles',
                    'image': 'Photos',
                    'video': 'Video',
                    'artwork': 'Artwork',
                  }.entries)
                    FilterChip(
                      selected: draft.formats.contains(e.key),
                      label: Text(e.value),
                      onSelected: (_) =>
                          _toggle('formats', draft.formats, e.key),
                    ),
                ],
              ),
              if (widget.member && companyAccountsEnabled)
                SwitchListTile.adaptive(
                  contentPadding: EdgeInsets.zero,
                  value: draft.promotions,
                  title: const Text('Offers in Following'),
                  subtitle: const Text(
                    'Allow labelled offers from companies you follow. Discovery stays free of promotions.',
                  ),
                  onChanged: (v) => _set('promotions', v),
                ),
              const Divider(),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.preview_outlined),
                title: const Text('Preview your feed'),
                trailing: Icon(preview ? Icons.expand_less : Icons.expand_more),
                onTap: () => setState(() => preview = !preview),
              ),
              if (preview) _Preview(draft),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: () => setState(() {
                    draft = const DiscoverySettings();
                    reset++;
                    error = null;
                  }),
                  icon: const Icon(Icons.restart_alt),
                  label: const Text('Reset preferences'),
                ),
              ),
            ],
          ),
        ),
        if (conflict)
          TextButton(
            onPressed: () {
              ref.invalidate(discoverySettingsProvider);
              ref.invalidate(liveFeedStateProvider);
            },
            child: const Text('Reload saved preferences'),
          ),
        if (error != null)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: Semantics(
              liveRegion: true,
              child: Text(error!, style: TextStyle(color: scheme.error)),
            ),
          ),
        Padding(
          padding: const EdgeInsets.all(16),
          child: SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: busy || conflict ? null : _save,
              child: Text(busy ? 'Saving…' : 'Apply to Discovery'),
            ),
          ),
        ),
      ],
    );
  }
}

class _Preview extends ConsumerWidget {
  const _Preview(this.draft);
  final DiscoverySettings draft;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final feed = ref
        .watch(feedListProvider)
        .firstWhere((f) => f.id == 'discover');
    final posts = ref.watch(liveFeedStateProvider(feed)).items;
    final results = draft.select(posts, preview: true);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          posts.isEmpty
              ? 'There are no loaded posts to preview.'
              : '${results.length} of ${posts.length} loaded posts match.',
        ),
        for (final item in results.take(3))
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(
              item.title.isEmpty ? item.body : item.title,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
            subtitle: Text(draft.match(item) ?? item.author),
          ),
      ],
    );
  }
}

class _TermInput extends StatefulWidget {
  const _TermInput({super.key, required this.label, required this.onAdd});
  final String label;
  final ValueChanged<String> onAdd;
  @override
  State<_TermInput> createState() => _TermInputState();
}

class _TermInputState extends State<_TermInput> {
  final controller = TextEditingController();
  String? error;
  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  void add() {
    final value = normalTerm(controller.text);
    if (value.isEmpty) return;
    if (value.length > 80 ||
        !RegExp(r'[\p{L}\p{N}]', unicode: true).hasMatch(value)) {
      setState(() => error = 'Use a name up to 80 characters.');
      return;
    }
    widget.onAdd(value);
    setState(() => error = null);
    controller.clear();
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 8),
    child: TextField(
      controller: controller,
      onSubmitted: (_) => add(),
      decoration: InputDecoration(
        labelText: widget.label,
        errorText: error,
        border: const OutlineInputBorder(),
        suffixIcon: IconButton(
          tooltip: widget.label,
          onPressed: add,
          icon: const Icon(Icons.add_circle_outline),
        ),
      ),
    ),
  );
}
