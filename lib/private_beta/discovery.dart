part of 'reader.dart';

class _Discovery extends StatefulWidget {
  const _Discovery({
    required super.key,
    required this.api,
    required this.onDenied,
  });

  final _ReaderApi api;
  final VoidCallback onDenied;

  @override
  State<_Discovery> createState() => _DiscoveryState();
}

class _DiscoveryState extends State<_Discovery> {
  final _stories = <String, _Story>{};
  String? _cursor;
  _Story? _selected;
  bool _loading = false;
  bool _settings = false;
  bool _humanOnly = false;
  String? _topic;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load({bool more = false}) async {
    if (_loading) {
      return;
    }
    setState(() {
      _loading = true;
      if (!more) {
        _stories.clear();
        _cursor = null;
      }
    });
    try {
      final page = await widget.api.discover(more ? _cursor : null);
      if (mounted) {
        setState(() {
          for (final story in page.stories) {
            _stories[story.id] = story;
          }
          _cursor = page.next;
          _loading = false;
        });
      }
    } on Exception {
      if (mounted) {
        widget.onDenied();
      }
    }
  }

  void _back() => setState(() => _selected = null);

  @override
  Widget build(BuildContext context) {
    final selected = _selected;
    if (selected != null) {
      return PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) {
            _back();
          }
        },
        child: ListView(
          key: ValueKey(selected.id),
          padding: const EdgeInsets.symmetric(vertical: 20),
          children: [
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: _back,
                icon: const Icon(Icons.arrow_back),
                label: const Text('Back to Discovery'),
              ),
            ),
            const SizedBox(height: 24),
            _StoryText(story: selected, full: true),
          ],
        ),
      );
    }
    final filtered = _topic != null || _humanOnly;
    final visible = _stories.values.where((story) {
      return (!_humanOnly || story.label == 'Human-authored') &&
          (_topic == null || story.topic == _topic);
    }).toList();
    return ListView.builder(
      key: const PageStorageKey('discovery'),
      padding: const EdgeInsets.only(top: 20, bottom: 40),
      itemCount: visible.length + 2,
      itemBuilder: (context, index) {
        if (index == 0) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'Discovery',
                      style: Theme.of(context).textTheme.headlineMedium,
                    ),
                  ),
                  IconButton(
                    tooltip: 'Discovery settings',
                    onPressed: () => setState(() => _settings = !_settings),
                    isSelected: _settings || filtered,
                    icon: const Icon(Icons.tune),
                  ),
                  IconButton(
                    tooltip: 'Refresh stories',
                    onPressed: _loading ? null : _load,
                    icon: const Icon(Icons.refresh),
                  ),
                ],
              ),
              if (_settings) _filters(context),
              const SizedBox(height: 12),
            ],
          );
        }
        if (index > visible.length) {
          return Column(
            children: [
              if (_loading)
                const Padding(
                  padding: EdgeInsets.all(36),
                  child: CircularProgressIndicator(),
                )
              else ...[
                if (visible.isEmpty)
                  _Notice(
                    title: filtered ? 'No matches yet' : 'No stories yet',
                    message: filtered
                        ? 'None of the stories loaded match your filters.'
                        : 'Published stories will appear here. Check back later or refresh Discovery.',
                    action: filtered ? 'Clear filters' : 'Refresh Discovery',
                    onPressed: filtered ? _reset : _load,
                  ),
                if (_cursor != null)
                  OutlinedButton(
                    onPressed: () => _load(more: true),
                    child: const Text('Load more stories'),
                  ),
              ],
            ],
          );
        }
        final story = visible[index - 1];
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Divider(height: 1),
            InkWell(
              onTap: () => setState(() => _selected = story),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 22),
                child: _StoryText(story: story),
              ),
            ),
          ],
        );
      },
    );
  }

  void _reset() {
    setState(() {
      _topic = null;
      _humanOnly = false;
    });
  }

  Widget _filters(BuildContext context) {
    final topics = {
      ?_topic,
      ..._stories.values.map((story) => story.topic).whereType<String>(),
    }.toList()..sort();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 12),
        Text(
          'Discovery settings',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 4),
        const Text('Filter the stories loaded in this reading session.'),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Human-authored only'),
          value: _humanOnly,
          onChanged: (value) => setState(() => _humanOnly = value),
        ),
        if (topics.isNotEmpty)
          Wrap(
            spacing: 8,
            children: [
              ChoiceChip(
                label: const Text('All topics'),
                selected: _topic == null,
                onSelected: (_) => setState(() => _topic = null),
              ),
              for (final topic in topics)
                ChoiceChip(
                  label: Text(topic),
                  selected: topic == _topic,
                  onSelected: (value) =>
                      setState(() => _topic = value ? topic : null),
                ),
            ],
          ),
      ],
    );
  }
}

class _StoryText extends StatelessWidget {
  const _StoryText({required this.story, this.full = false});
  final _Story story;
  final bool full;

  @override
  Widget build(BuildContext context) {
    final type = Theme.of(context).textTheme;
    final colors = Theme.of(context).colorScheme;
    final date = MaterialLocalizations.of(context).formatMediumDate(story.date);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (story.author case final author?)
          Text(author, style: type.titleMedium),
        Text(
          [date, ?story.topic, story.label].join('  ·  '),
          style: type.labelMedium?.copyWith(color: colors.onSurfaceVariant),
        ),
        const SizedBox(height: 14),
        Text(
          story.body,
          maxLines: full ? null : 5,
          overflow: full ? null : TextOverflow.ellipsis,
          style: type.bodyLarge?.copyWith(
            fontSize: full ? 19 : 17,
            height: 1.65,
          ),
        ),
        if (!full) ...[
          const SizedBox(height: 14),
          Row(
            children: [
              Flexible(child: Text('Read story', style: type.labelLarge)),
              const SizedBox(width: 6),
              const Icon(Icons.arrow_forward, size: 18),
            ],
          ),
        ],
      ],
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({
    required this.title,
    required this.message,
    required this.action,
    required this.onPressed,
  });

  final String title;
  final String message;
  final String action;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.symmetric(vertical: 28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              title,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const SizedBox(height: 8),
            Text(message, textAlign: TextAlign.center),
            const SizedBox(height: 20),
            FilledButton(onPressed: onPressed, child: Text(action)),
          ],
        ),
      ),
    );
  }
}
