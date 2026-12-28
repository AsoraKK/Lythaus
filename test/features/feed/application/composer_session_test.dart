import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/core/analytics/analytics_events.dart';
import 'package:lythaus/core/analytics/analytics_providers.dart';
import 'package:lythaus/core/error/error_codes.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/content_mutation.dart';
import 'package:lythaus/features/feed/application/content_recovery_storage.dart';
import 'package:lythaus/features/feed/application/post_creation_providers.dart';
import 'package:lythaus/features/feed/application/social_feed_providers.dart';
import 'package:lythaus/features/feed/domain/models.dart';
import 'package:lythaus/features/feed/domain/post_repository.dart';
import 'package:lythaus/features/feed/domain/social_feed_repository.dart';
import 'package:lythaus/features/feed/presentation/content_submission_gate.dart';
import 'package:lythaus/features/feed/presentation/create_post_screen.dart';
import 'package:lythaus/ui/components/create_post_modal.dart';
import 'package:lythaus/ui/screens/home/home_feed_navigator.dart';
import '../../../helpers/content_recovery.dart';
import '../../../helpers/feed_session.dart';

class _RefreshFeeds extends Fake implements SocialFeedRepository {
  @override
  Future<FeedResponse> getTrendingFeed({
    int page = 1,
    int pageSize = 20,
    String? token,
  }) async => FeedResponse.fromCursor(posts: const []);

  @override
  Future<FeedResponse> getNewCreatorsFeed({
    int page = 1,
    int pageSize = 20,
    String? token,
  }) async => FeedResponse.fromCursor(posts: const []);
}

class _Posts extends Fake implements PostRepository {
  final requests = <CreatePostRequest>[];
  CreatePostResult? result;
  @override
  Future<CreatePostResult> createPost({
    required CreatePostRequest request,
    required String token,
  }) async {
    requests.add(request);
    return result ?? (throw StateError('Lost response'));
  }
}

CreatePostSuccess _published() => CreatePostSuccess(
  Post(
    id: 'posted',
    authorId: 'member',
    authorUsername: 'Reader',
    text: 'A new report',
    createdAt: DateTime.utc(2026),
    moderationState: 'allowed',
  ),
);

ProviderContainer _account(_Posts posts, {String? token = 'synthetic'}) {
  final container = ProviderContainer(
    overrides: [
      authStateProvider.overrideWith(
        (_) => FeedTestAuth(feedTestUser('member')),
      ),
      jwtProvider.overrideWith((_) async => token),
      contentRecoveryStorageProvider.overrideWithValue(
        MemoryContentRecoveryStorage(),
      ),
      postRepositoryProvider.overrideWithValue(posts),
      socialFeedServiceProvider.overrideWithValue(_RefreshFeeds()),
      contentSubmissionPresentationEnabledProvider.overrideWithValue(true),
    ],
  );
  addTearDown(container.dispose);
  return container;
}

Future<void> _tap(WidgetTester tester, String label) async {
  await tester.ensureVisible(find.text(label));
  await tester.tap(find.text(label));
  await tester.pumpAndSettle();
}

Future<void> _show(
  WidgetTester tester,
  ProviderContainer container, {
  bool modal = true,
}) async {
  await tester.binding.setSurfaceSize(const Size(850, 1200));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp(
        home: Scaffold(
          body: modal
              ? Builder(
                  builder: (context) => TextButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => const Scaffold(body: CreatePostModal()),
                      ),
                    ),
                    child: const Text('Compose'),
                  ),
                )
              : const OwnSubmissionsMenu(),
          floatingActionButton: modal ? null : const CreatePostFAB(),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  if (modal) await _tap(tester, 'Compose');
}

Future<void> _write(WidgetTester tester) async {
  await tester.enterText(find.byType(TextField).first, 'A new report');
  await tester.pumpAndSettle();
  await _tap(tester, 'My own words');
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  test('proof fields survive independent edits and expire on reset', () async {
    final container = _account(_Posts());
    final composer = container.read(postCreationProvider.notifier);
    await container
        .read(contentMutationRegistryProvider)
        .flushPendingJournalWrites();
    composer
      ..setAiLabel('unknown')
      ..updateCaptureMetadataHash('capture')
      ..updateEditHistoryHash('edit')
      ..updateSourceAttestationUrl('https://example.invalid/source')
      ..setIsNews(true)
      ..setContentType('image');
    final state = container.read(postCreationProvider);
    expect(state.validationError, 'Choose how you wrote this text.');
    expect(state.isNews, isTrue);
    expect(state.canSafelyReload, isFalse);
    expect(composer.validate(), contains('Images cannot be attached'));
    expect(state.proofSignals.captureMetadataHash, 'capture');
    expect(state.proofSignals.editHistoryHash, 'edit');
    expect(
      state.proofSignals.sourceAttestationUrl,
      'https://example.invalid/source',
    );
    composer.updateEditHistoryHash(null);
    final revised = container.read(postCreationProvider).proofSignals;
    expect(revised.captureMetadataHash, 'capture');
    expect(revised.editHistoryHash, isNull);
    expect(revised.sourceAttestationUrl, 'https://example.invalid/source');
    composer.reset();
    expect(container.read(postCreationProvider).canSafelyReload, isTrue);
    await container
        .read(contentMutationRegistryProvider)
        .flushPendingJournalWrites();
  });

  test('missing token keeps the draft and prevents a write', () async {
    final posts = _Posts();
    final container = _account(posts, token: null);
    final composer = container.read(postCreationProvider.notifier);
    composer
      ..updateText('Draft')
      ..setAiLabel('human');
    expect(await composer.submit(), isFalse);
    expect(
      container.read(postCreationProvider).errorResult?.code,
      'auth_required',
    );
    expect(posts.requests, isEmpty);
    composer.clearError();
    expect(container.read(postCreationProvider).hasError, isFalse);
    expect(container.read(postCreationProvider).text, 'Draft');
    await container
        .read(contentMutationRegistryProvider)
        .flushPendingJournalWrites();
  });

  test(
    'lost submission locks edits and retries with the same durable key',
    () async {
      final posts = _Posts();
      final container = _account(posts);
      final composer = container.read(postCreationProvider.notifier);
      composer
        ..updateText('A new report')
        ..setAiLabel('human');
      expect(await composer.submit(), isFalse);
      expect(
        container.read(postCreationProvider).errorResult?.outcomeUncertain,
        isTrue,
      );
      composer
        ..updateText('different')
        ..setIsNews(true)
        ..clearError();
      expect(container.read(postCreationProvider).text, 'A new report');
      expect(container.read(postCreationProvider).isNews, isFalse);
      posts.result = _published();
      expect(await composer.submit(), isTrue);
      expect(posts.requests, hasLength(2));
      expect(posts.requests.first.idempotencyKey, isNotEmpty);
      expect(
        posts.requests.last.idempotencyKey,
        posts.requests.first.idempotencyKey,
      );
      expect(
        container.read(contentMutationRegistryProvider).owned.single.id,
        'posted',
      );
    },
  );

  testWidgets('policy dialog and news toggle preserve the draft on cancel', (
    tester,
  ) async {
    final posts = _Posts();
    final container = _account(posts);
    await _show(tester, container);
    await _write(tester);
    await _tap(tester, 'Posting policy');
    expect(find.byType(AlertDialog), findsOneWidget);
    await _tap(tester, 'Done');
    await _tap(tester, 'This is News');
    expect(container.read(postCreationProvider).isNews, isTrue);
    await _tap(tester, 'Cancel');
    expect(find.text('Compose'), findsOneWidget);
    expect(container.read(postCreationProvider).text, 'A new report');
    expect(posts.requests, isEmpty);
  });

  testWidgets(
    'recoverable rejection displays the reason and a successful retry logs first post',
    (tester) async {
      final posts = _Posts()
        ..result = const CreatePostError(message: 'Revise your text');
      final container = _account(posts);
      await _show(tester, container);
      await _write(tester);
      await _tap(tester, 'Post');
      expect(find.text('Revise your text'), findsOneWidget);
      posts.result = _published();
      await _tap(tester, 'Post');
      expect(find.text('Posted to Lythaus'), findsOneWidget);
      expect(find.byType(CreatePostModal), findsNothing);
      expect(
        await container
            .read(analyticsEventTrackerProvider)
            .wasLogged(AnalyticsEvents.firstPost, userId: 'member'),
        isTrue,
      );
      expect(container.read(postCreationProvider).text, isEmpty);
    },
  );

  for (final modal in [true, false]) {
    testWidgets(
      'device refusal clears inline error after showing notice, modal=$modal',
      (tester) async {
        final posts = _Posts()
          ..result = const CreatePostError(
            message: 'Internal refusal',
            code: ErrorCodes.deviceIntegrityBlocked,
          );
        final container = _account(posts);
        await _show(tester, container, modal: modal);
        if (!modal) await _tap(tester, 'Post');
        await _write(tester);
        await _tap(tester, 'Post');
        expect(find.text('Security Notice'), findsOneWidget);
        expect(find.text('Internal refusal'), findsNothing);
        await _tap(tester, 'OK');
        expect(container.read(postCreationProvider).hasError, isFalse);
        expect(container.read(postCreationProvider).text, 'A new report');
      },
    );
  }

  for (final restricted in [false, true]) {
    testWidgets(
      'closing the response sheet retains unpublished text, restricted=$restricted',
      (tester) async {
        final posts = _Posts()
          ..result = restricted
              ? const CreatePostBlocked(
                  message: 'Restricted',
                  categories: ['policy'],
                )
              : const CreatePostLimitExceeded(
                  message: 'Reached limit',
                  limit: 1,
                  currentCount: 1,
                  tier: 'Free',
                  retryAfter: Duration(minutes: 20),
                );
        final container = _account(posts);
        await _show(tester, container);
        await _write(tester);
        await _tap(tester, 'Post');
        await _tap(tester, restricted ? 'Close' : 'Got it');
        expect(find.byType(BottomSheet), findsNothing);
        expect(find.text('A new report'), findsOneWidget);
      },
    );
  }

  testWidgets(
    'submissions menu reopens a saved draft and clears it on account change',
    (tester) async {
      final container = _account(_Posts());
      final journal = container.read(contentMutationRegistryProvider);
      final attempt = await journal.beginDurable('post-create:member', {
        'body': 'Old report',
        'declaredCreationMode': 'human',
      });
      await journal.finishDurable(
        attempt,
        uncertain: false,
        receipt: const OwnedContent('post', 'previous'),
      );
      await journal.saveDraft('post-create:member', {
        'body': 'Private draft',
        'declaredCreationMode': 'human',
      });
      await _show(tester, container, modal: false);
      await _tap(tester, 'Your submissions');
      expect(find.text('Your submission 1'), findsOneWidget);
      await _tap(tester, 'Resume saved post');
      expect(find.text('Private draft'), findsOneWidget);
      container
          .read(authStateProvider.notifier)
          .setUser(feedTestUser('another'));
      await tester.pumpAndSettle();
      expect(find.text('Private draft'), findsNothing);
      expect(container.read(postCreationProvider).text, isEmpty);
    },
  );
}
