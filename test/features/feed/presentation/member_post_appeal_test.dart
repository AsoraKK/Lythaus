import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/design_system/theme/lyth_theme.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/content_recovery_storage.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';
import 'package:lythaus/features/feed/application/post_creation_providers.dart';
import 'package:lythaus/features/feed/domain/post_repository.dart';
import 'package:lythaus/features/feed/presentation/content_submission_gate.dart';
import 'package:lythaus/features/feed/presentation/create_post_screen.dart';
import 'package:lythaus/features/moderation/application/community_review.dart';
import 'package:lythaus/features/moderation/presentation/screens/community_review_screen.dart';

import '../../../helpers/content_recovery.dart';
import '../../../helpers/feed_session.dart';

const _publishing = bool.fromEnvironment('TEXT_PUBLISHING');
const _blocked = PostCreationState(
  text: 'Blocked draft',
  result: CreatePostBlocked(
    message:
        'The authorship check flagged this text. It was kept private. You can appeal in your account.',
    categories: [],
    appealEligible: true,
    appealCaseId: 'case-1',
  ),
);

class _Composer extends PostCreationNotifier {
  _Composer(super.ref) : super() {
    state = _blocked;
  }

  void edit() =>
      state = const PostCreationState(text: 'Blocked draft', aiLabel: 'human');
  void flag() => state = _blocked;
}

class _Decisions implements CommunityReviewService {
  bool failRead = false, failSend = false;
  int calls = 0, peerReads = 0;
  Completer<void>? hold;
  String? saved;
  (String, String)? challenged;
  bool empty = false;
  @override
  Future<List<ReviewData>> list(
    FeedReadSession session, {
    required bool review,
  }) async {
    if (review) {
      peerReads++;
      return [];
    }
    if (failRead) throw StateError('network offline');
    if (empty) return [];
    return [
      {
        'caseId': 'case-1',
        'decisionId': 'decision-1',
        'state': saved == null ? 'eligible' : 'submitted',
        'recordedAt': '2026-10-20T12:00:00Z',
        'contentType': 'post',
        if (saved != null) 'appealId': 'appeal-1',
      },
    ];
  }

  @override
  Future<void> appeal(
    FeedReadSession session,
    ReviewData item,
    String message,
  ) async {
    calls++;
    challenged = (item['caseId'] as String, item['decisionId'] as String);
    if (failSend) throw StateError('network offline');
    if (hold != null) await hold!.future;
    session.requireCurrent();
    saved = message;
  }

  @override
  Future<void> ballot(
    FeedReadSession session,
    ReviewData item,
    ReviewChoice choice,
  ) => throw StateError('unexpected ballot');
  @override
  Future<void> withdraw(FeedReadSession session, String id) =>
      throw StateError('unexpected withdrawal');
}

void main() {
  late _Decisions service;
  late FeedTestAuth auth;
  setUp(() {
    service = _Decisions();
    auth = FeedTestAuth(feedTestUser('author'));
  });

  Future<void> composer(
    WidgetTester t, {
    double scale = 1,
    bool small = false,
  }) async {
    t.view.physicalSize = small ? const Size(320, 568) : const Size(390, 844);
    t.view.devicePixelRatio = 1;
    if (small) t.view.viewInsets = const FakeViewPadding(bottom: 280);
    addTearDown(t.view.reset);
    await t.pumpWidget(
      ProviderScope(
        overrides: [
          authStateProvider.overrideWith((ref) => auth),
          jwtProvider.overrideWith((ref) async => 'fixture'),
          contentRecoveryStorageProvider.overrideWithValue(
            MemoryContentRecoveryStorage(),
          ),
          postCreationProvider.overrideWith((ref) => _Composer(ref)),
          communityReviewServiceProvider.overrideWithValue(service),
          // Also exercise the case page in the default unit suite. The release
          // suite uses both real build flags and the actual route selection.
          if (!_publishing) ...[
            contentSubmissionPresentationEnabledProvider.overrideWithValue(
              true,
            ),
            postAppealPageProvider.overrideWithValue(
              (id) => CommunityReviewScreen(initialCaseId: id),
            ),
          ],
        ],
        child: MaterialApp(
          theme: LythausTheme.light(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(scale)),
            child: child!,
          ),
          home: const CreatePostScreen(),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    expect(
      find.textContaining('Posting and edits are unavailable'),
      findsNothing,
    );
    expect(
      find.textContaining('Once published, your text is visible'),
      findsOneWidget,
    );
    expect(find.text('Photos are not available yet'), findsOneWidget);
  }

  Future<void> clickAction(WidgetTester t, String title) async {
    final target = find.text(title);
    await t.ensureVisible(target);
    await t.pumpAndSettle();
    expect(target.hitTestable(), findsOneWidget);
    await t.tap(target);
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
  }

  Future<void> openAppeal(WidgetTester t) async {
    await clickAction(t, 'Appeal');
    expect(find.byType(CommunityReviewScreen), findsOneWidget);
    if (_publishing) {
      expect(find.text('Review cases'), findsNothing);
      expect(service.peerReads, 0);
    }
  }

  Future<void> fill(WidgetTester t) async {
    expect(find.byType(CommunityReviewScreen), findsOneWidget);
    await t.scrollUntilVisible(
      find.text('Available to appeal'),
      120,
      scrollable: find
          .descendant(
            of: find.byType(ListView).first,
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await t.pumpAndSettle();
    expect(find.text('Available to appeal'), findsOneWidget);
    final field = find.byType(TextField);
    await t.ensureVisible(field);
    await t.pumpAndSettle();
    await t.enterText(field, 'I wrote this report myself.');
    await t.pumpAndSettle();
    expect(
      t
          .widget<FilledButton>(
            find.widgetWithText(FilledButton, 'Submit appeal'),
          )
          .onPressed,
      isNull,
    );
    await clickAction(t, 'I confirm this appeal.');
  }

  testWidgets(
    'a new flag scrolls back to the decision and dismisses the keyboard',
    (t) async {
      await composer(t, small: true);
      final scope = ProviderScope.containerOf(
        t.element(find.byType(CreatePostScreen)),
        listen: false,
      );
      final notifier = scope.read(postCreationProvider.notifier) as _Composer;
      notifier.edit();
      await t.pumpAndSettle();
      await t.showKeyboard(find.byType(TextField));
      await t.ensureVisible(find.text('Posting policy'));
      await t.pumpAndSettle();
      final scroll = Scrollable.of(
        t.element(find.text('Posting policy')),
      ).position;
      expect(scroll.pixels, greaterThan(0));
      notifier.flag();
      await t.pumpAndSettle();
      expect(scroll.pixels, 0);
      expect(t.testTextInput.isVisible, isFalse);
      expect(find.text('Content Blocked').hitTestable(), findsOneWidget);
      expect(t.takeException(), isNull);
    },
  );
  testWidgets('author submits from composer and sees acknowledgement', (
    t,
  ) async {
    await composer(t);
    await openAppeal(t);
    await fill(t);
    await clickAction(t, 'Submit appeal');
    expect(service.saved, 'I wrote this report myself.');
    expect(service.challenged, ('case-1', 'decision-1'));
    expect(
      find.textContaining(
        _publishing ? 'Appeal received' : 'Submitted for screening',
      ),
      findsOneWidget,
    );
    expect(find.text('Submit appeal'), findsNothing);
    if (_publishing) expect(find.text('Withdraw appeal'), findsNothing);
    expect(service.calls, 1);
  });
  testWidgets('network loss results in refresh rather than blind retry', (
    t,
  ) async {
    service.failRead = true;
    await composer(t);
    await openAppeal(t);
    expect(
      find.textContaining('Your cases could not be loaded'),
      findsOneWidget,
    );
    service.failRead = false;
    await clickAction(t, 'Refresh cases');
    await fill(t);
    service.failSend = true;
    await clickAction(t, 'Submit appeal');
    expect(find.textContaining('Change unconfirmed.'), findsOneWidget);
    expect(
      t
          .widget<FilledButton>(
            find.widgetWithText(FilledButton, 'Submit appeal'),
          )
          .onPressed,
      isNull,
    );
    expect(service.calls, 1);
    await clickAction(t, 'Refresh cases');
    expect(find.text('Available to appeal'), findsOneWidget);
  });
  testWidgets('cancel returns to original composer with no request', (t) async {
    await composer(t);
    await openAppeal(t);
    await t.binding.handlePopRoute();
    await t.pumpAndSettle();
    expect(service.calls, 0);
    expect(find.byType(CommunityReviewScreen), findsNothing);
    expect(find.text('Appeal'), findsOneWidget);
  });
  testWidgets(
    'double opening a case must not leave a second copy on the stack',
    (t) async {
      await composer(t);
      final b = t.widget<TextButton>(find.widgetWithText(TextButton, 'Appeal'));
      b.onPressed!();
      b.onPressed!();
      await t.pumpAndSettle();
      expect(
        find.byType(CommunityReviewScreen, skipOffstage: false),
        findsOneWidget,
      );
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(find.text('Appeal'), findsOneWidget);
      expect(service.calls, 0);
    },
  );
  testWidgets(
    'switching accounts removes the prior decision and ignores late submission',
    (t) async {
      await composer(t);
      await openAppeal(t);
      await fill(t);
      service.hold = Completer<void>();
      await clickAction(t, 'Submit appeal');
      expect(service.calls, 1);
      service.empty = true;
      auth.setUser(feedTestUser('other'));
      await t.pumpAndSettle();
      service.hold!.complete();
      await t.pumpAndSettle();
      expect(find.textContaining('I wrote this report myself.'), findsNothing);
      expect(find.textContaining('Appeal received'), findsNothing);
      expect(service.saved, isNull);
      expect(t.takeException(), isNull);
      expect(find.byType(CommunityReviewScreen), findsNothing);
    },
  );
  for (final scale in [1.0, 2.0]) {
    testWidgets('blocked composer with keyboard, 320 px, scale=$scale', (
      t,
    ) async {
      await composer(t, small: true, scale: scale);
      await openAppeal(t);
      await fill(t);
      await clickAction(t, 'Submit appeal');
      expect(t.takeException(), isNull);
      expect(service.calls, 1);
    });
  }
}
