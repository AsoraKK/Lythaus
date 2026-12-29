import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/features/feed/application/post_creation_providers.dart';
import 'package:lythaus/features/feed/domain/post_repository.dart';

/// Enabled only in builds paired with the automatic publication API.
final contentSubmissionPresentationEnabledProvider = Provider<bool>(
  (ref) => const bool.fromEnvironment('TEXT_PUBLISHING'),
);

/// Explains the unavailable submission action without promising a saved draft.
const contentSubmissionUnavailableMessage =
    'Posting and edits are unavailable while publication checks are being '
    'validated. You can keep a private draft on this device.';

/// Preserves uncertainty when an older request cannot currently be retried.
const contentSubmissionPendingMessage =
    'A previous submission is awaiting confirmation. Its saved details are '
    'retained and will not be retried while posting is unavailable.';

/// Guidance for text contributions, regardless of where they are composed.
const contentPostingPolicyMessage =
    'AI-generated or AI-edited media are not permitted.\n'
    'Disclose AI-written text. The limit is $aiAssistedPublicTextMaxGraphemes characters.\n'
    'This includes text written entirely by AI. The limit applies to the '
    'whole contribution. It earns no authorship points.\n'
    'Spelling and grammar checks, formatting and transcribing your own '
    'speech are allowed.\n'
    'Ordinary text may contain up to 5,000 characters.\n'
    'If we get an authorship decision wrong, you can appeal at any level.\n'
    'When you submit, OpenAI checks the text for safety. Lythaus also '
    'checks authorship for text of 250 characters or more. '
    'Only text that passes the required checks can be published.';

/// A single declaration covers generated text and substantive AI assistance.
/// Private drafts stay editable even when too long to publish.
class TextDisclosure extends StatelessWidget {
  /// Uses the existing two-category public declaration contract.
  const TextDisclosure({
    super.key,
    required this.value,
    required this.text,
    required this.onChanged,
  });

  /// The current human or assisted selection, or null until chosen.
  final String? value;

  /// Text to count using the same trimmed graphemes as submission.
  final String text;

  /// Null while the draft is locked, restoring or being sent.
  final ValueChanged<String>? onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final count = userPerceivedCharacterCount(text);
    const limit = aiAssistedPublicTextMaxGraphemes;
    final assisted = value == 'assisted';
    final overLimit = assisted && count > limit;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text('Who wrote this?', style: theme.textTheme.labelLarge),
        Wrap(
          spacing: 8,
          children: [
            for (final option in const {
              'human': 'My own words',
              'assisted': 'I used AI',
            }.entries)
              ChoiceChip(
                label: Text(option.value),
                selected: value == option.key,
                onSelected: onChanged == null
                    ? null
                    : (_) => onChanged!(option.key),
              ),
          ],
        ),
        Semantics(
          liveRegion: overLimit,
          child: Text(
            assisted
                ? '$count/$limit characters · AI-written or assisted text '
                      'earns no authorship points.'
                : 'Choose “I used AI” if AI wrote any of the text. '
                      'Spelling and grammar checks are fine.',
            style: theme.textTheme.bodySmall?.copyWith(
              color: overLimit ? theme.colorScheme.error : null,
            ),
          ),
        ),
        const SizedBox(height: 8),
        Text(
          'Submitted text goes to OpenAI for a safety check. '
          'Lythaus also checks authorship at 250 characters or more.',
          style: theme.textTheme.bodySmall,
        ),
      ],
    );
  }
}

/// Validates ordinary draft size without inferring a creation declaration.
String? contentDraftValidationError(String text) =>
    text.length > postTextMaxLength
    ? 'Text cannot exceed $postTextMaxLength characters.'
    : null;

/// Opens the posting rules without exposing an authorship selector.
Future<void> showContentPostingPolicy(BuildContext context) => showDialog<void>(
  context: context,
  builder: (dialogContext) => AlertDialog(
    scrollable: true,
    title: const Text('Posting policy'),
    content: const Text(contentPostingPolicyMessage),
    actions: [
      TextButton(
        onPressed: () => Navigator.of(dialogContext).pop(),
        child: const Text('Done'),
      ),
    ],
  ),
);
