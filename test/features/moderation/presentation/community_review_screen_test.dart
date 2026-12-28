import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';
import 'package:lythaus/features/moderation/application/community_review.dart';
import 'package:lythaus/features/moderation/presentation/screens/community_review_screen.dart';
import '../../../helpers/feed_session.dart';

class _Service implements CommunityReviewService {
  String? statement;
  ReviewChoice? choice;
  bool withdrawn = false;
  bool publicationHold = false;

  @override
  Future<List<ReviewData>> list(
    FeedReadSession session, {
    required bool review,
  }) async => [
    if (review)
      {
        'question': 'Review this version',
        'appealId': 'appeal',
        'state': 'open',
        'closesAt': '2026-11-04T00:00:00Z',
        'evidence': {'preview': 'Safe excerpt', 'ruleContext': 'Rule'},
        if (choice != null) 'ownBallot': {'choice': choice!.code},
      }
    else
      {
        'caseId': 'case',
        'decisionId': 'decision',
        'contentType': 'post',
        if (publicationHold) 'restoration': 'publication_rule_hold',
        'state': publicationHold
            ? 'resolved_allow'
            : withdrawn
            ? 'withdrawn'
            : statement == null
            ? 'eligible'
            : 'submitted',
        'recordedAt': '2026-10-20T12:00:00Z',
        'appealId': 'appeal',
      },
  ];

  @override
  Future<void> appeal(
    FeedReadSession session,
    ReviewData item,
    String message,
  ) async {
    statement = message;
  }

  @override
  Future<void> ballot(
    FeedReadSession session,
    ReviewData item,
    ReviewChoice value,
  ) async {
    choice = value;
  }

  @override
  Future<void> withdraw(FeedReadSession session, String id) async {
    withdrawn = true;
  }
}

void main() {
  for (final denied in [true, false]) {
    testWidgets(
      denied
          ? 'review permission errors preserve the right to appeal'
          : 'missing author decisions and empty review queues have distinct messages',
      (tester) async {
        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (ref) => FeedTestAuth(feedTestUser('reader')),
              ),
              jwtProvider.overrideWith((ref) async => 'test'),
              communityReviewListProvider.overrideWith((ref, review) async {
                if (!denied) return <ReviewData>[];
                final options = RequestOptions(path: '/appeals');
                throw DioException(
                  requestOptions: options,
                  response: Response<void>(
                    requestOptions: options,
                    statusCode: review ? 403 : 503,
                  ),
                );
              }),
            ],
            child: const MaterialApp(
              home: CommunityReviewScreen(initialCaseId: 'missing'),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(
          find.textContaining(
            denied
                ? 'Your cases could not be loaded'
                : 'That decision is not listed',
          ),
          findsOneWidget,
        );
        await tester.tap(find.text('Review cases'));
        await tester.pumpAndSettle();
        expect(
          find.textContaining(
            denied
                ? 'You can still appeal your own decisions'
                : 'No reviews available.',
          ),
          findsOneWidget,
        );
        expect(find.text('Submit response'), findsNothing);
      },
    );
  }

  testWidgets('a successful appeal can still leave a post private', (
    tester,
  ) async {
    final auth = FeedTestAuth(feedTestUser('author'));
    final service = _Service()..publicationHold = true;
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authStateProvider.overrideWith((ref) => auth),
          jwtProvider.overrideWith((ref) async => 'token'),
          communityReviewServiceProvider.overrideWithValue(service),
        ],
        child: const MaterialApp(
          home: CommunityReviewScreen(initialCaseId: 'case'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Appeal successful'), findsOneWidget);
    expect(find.textContaining('The work remains private.'), findsOneWidget);
    expect(find.text('Submit appeal'), findsNothing);
    expect(find.text('Withdraw appeal'), findsNothing);
  });

  testWidgets(
    'a member can submit and withdraw their own appeal, then review a safe excerpt',
    (tester) async {
      final auth = FeedTestAuth(feedTestUser('reader'));
      final service = _Service();
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authStateProvider.overrideWith((ref) => auth),
            jwtProvider.overrideWith((ref) async => 'token'),
            communityReviewServiceProvider.overrideWithValue(service),
          ],
          child: const MaterialApp(home: CommunityReviewScreen()),
        ),
      );
      Future<void> tap(Finder target) async {
        // Settle text entry and scroll the expanded card before tapping.
        await tester.pumpAndSettle();
        await tester.ensureVisible(target);
        await tester.pumpAndSettle();
        await tester.tap(target);
        await tester.pumpAndSettle();
      }

      await tester.pumpAndSettle();
      expect(find.textContaining('at any reputation level'), findsOneWidget);
      await tap(find.text('Available to appeal'));
      await tester.enterText(
        find.byType(TextField),
        'Please review the source.',
      );
      await tap(find.byType(Checkbox));
      await tap(find.text('Submit appeal'));
      expect(service.statement, 'Please review the source.');
      await tap(find.text('Submitted for screening'));
      await tap(find.byType(Checkbox));
      await tap(find.text('Withdraw appeal'));
      expect(service.withdrawn, isTrue);
      expect(find.text('Appeal withdrawn'), findsOneWidget);
      await tap(find.text('Review cases'));
      expect(find.textContaining('Levels 3, 4 and 5'), findsOneWidget);
      expect(find.textContaining('Trial points'), findsOneWidget);
      await tap(find.text('Awaiting your review'));
      expect(find.text('Safe excerpt'), findsOneWidget);
      await tap(find.text('Rule applied incorrectly'));
      expect(
        tester
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'Submit response'),
            )
            .onPressed,
        isNull,
      );
      await tap(find.byType(Checkbox));
      await tap(find.text('Submit response'));
      expect(service.choice, ReviewChoice.allow);
      expect(find.text('Response recorded'), findsOneWidget);
      await auth.signOut();
      await tester.pumpAndSettle();
      expect(find.text('Response recorded'), findsNothing);
      expect(find.text('Sign in to see appeals.'), findsOneWidget);
    },
  );
}
