import 'package:dio/dio.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/moderation/application/moderation_providers.dart';
import 'package:lythaus/features/moderation/domain/moderation_repository.dart';
import 'package:lythaus/widgets/post_actions.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';

class _MockModerationRepository extends Mock implements ModerationRepository {}

Widget _buildPostActions({
  required ModerationRepository repository,
  String? token,
  bool isLiked = false,
  int likeCount = 0,
  int commentCount = 0,
}) {
  return ProviderScope(
    overrides: [
      moderationClientProvider.overrideWithValue(repository),
      jwtProvider.overrideWith((ref) async => token),
    ],
    child: MaterialApp(
      home: Scaffold(
        body: Center(
          child: PostActions(
            contentId: 'post-1',
            contentType: 'post',
            isLiked: isLiked,
            likeCount: likeCount,
            commentCount: commentCount,
          ),
        ),
      ),
    ),
  );
}

void main() {
  testWidgets('cancelling discards the report and its details', (tester) async {
    final repository = _MockModerationRepository();
    await tester.pumpWidget(
      _buildPostActions(repository: repository, token: 'token'),
    );
    await tester.tap(find.text('Report'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Private context');
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    verifyZeroInteractions(repository);
    await tester.tap(find.text('Report'));
    await tester.pumpAndSettle();
    expect(find.text('Private context'), findsNothing);
  });

  testWidgets('retry preserves the selected reason and supporting context', (
    tester,
  ) async {
    final repository = _MockModerationRepository();
    var attempts = 0;
    when(
      () => repository.flagContent(
        contentId: 'post-1',
        contentType: 'post',
        reason: 'spam',
        additionalDetails: 'Repeated links',
        token: 'token',
      ),
    ).thenAnswer((_) async {
      if (++attempts == 1) {
        throw const ModerationException('Please try later', statusCode: 503);
      }
      return {'message': 'Report received'};
    });
    await tester.pumpWidget(
      _buildPostActions(repository: repository, token: 'token'),
    );
    await tester.tap(find.text('Report'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Spam or Fake Content'));
    await tester.tap(find.text('Spam or Fake Content'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Repeated links');
    await tester.tap(find.text('Submit Report'));
    await tester.pumpAndSettle();
    expect(find.text('Please try later'), findsOneWidget);
    expect(attempts, 1);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('Report received'), findsOneWidget);
    expect(attempts, 2);
    expect(find.text('Retry'), findsNothing);
  });

  DioException httpFailure(int status) {
    final request = RequestOptions(path: '/reports');
    return DioException(
      requestOptions: request,
      response: Response<Map<String, dynamic>>(
        requestOptions: request,
        statusCode: status,
        data: {'error': 'Report already submitted'},
      ),
    );
  }

  for (final (failure, message) in [
    (httpFailure(401), 'Please log in to report content'),
    (httpFailure(429), 'Too many reports. Please wait before reporting again.'),
    (httpFailure(409), 'Report already submitted'),
    (Exception('Offline'), 'Exception: Offline'),
  ]) {
    testWidgets(
      'report failure shows "$message" and waits for explicit retry',
      (tester) async {
        final repository = _MockModerationRepository();
        when(
          () => repository.flagContent(
            contentId: 'post-1',
            contentType: 'post',
            reason: 'community_violation',
            token: 'token',
          ),
        ).thenThrow(failure);
        await tester.pumpWidget(
          _buildPostActions(repository: repository, token: 'token'),
        );
        await tester.tap(find.text('Report'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Submit Report'));
        await tester.pumpAndSettle();
        expect(find.text(message), findsOneWidget);
        expect(find.text('Retry'), findsOneWidget);
        verify(
          () => repository.flagContent(
            contentId: 'post-1',
            contentType: 'post',
            reason: 'community_violation',
            token: 'token',
          ),
        ).called(1);
      },
    );
  }

  testWidgets('formats counts in action labels', (tester) async {
    final repository = _MockModerationRepository();
    await tester.binding.setSurfaceSize(const Size(1200, 900));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      _buildPostActions(
        repository: repository,
        token: 'token',
        isLiked: true,
        likeCount: 1500,
        commentCount: 1200000,
      ),
    );

    expect(find.text('1.5K'), findsOneWidget);
    expect(find.text('1.2M'), findsOneWidget);
    expect(find.text('Share'), findsOneWidget);
  });

  testWidgets('submits report and shows success message', (tester) async {
    final repository = _MockModerationRepository();
    await tester.binding.setSurfaceSize(const Size(1200, 900));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    when(
      () => repository.flagContent(
        contentId: 'post-1',
        contentType: 'post',
        reason: any(named: 'reason'),
        additionalDetails: any(named: 'additionalDetails'),
        token: 'token',
      ),
    ).thenAnswer((_) async => {'message': 'Report submitted'});

    await tester.pumpWidget(
      _buildPostActions(repository: repository, token: 'token'),
    );

    await tester.tap(find.text('Report'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Submit Report'));
    await tester.pumpAndSettle();

    verify(
      () => repository.flagContent(
        contentId: 'post-1',
        contentType: 'post',
        reason: any(named: 'reason'),
        additionalDetails: any(named: 'additionalDetails'),
        token: 'token',
      ),
    ).called(1);
    expect(find.text('Report submitted'), findsOneWidget);
  });

  testWidgets('shows auth error when token missing', (tester) async {
    final repository = _MockModerationRepository();
    await tester.binding.setSurfaceSize(const Size(1200, 900));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      _buildPostActions(repository: repository, token: null),
    );

    await tester.tap(find.text('Report'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Submit Report'));
    await tester.pumpAndSettle();

    expect(find.text('User not authenticated'), findsOneWidget);
    verifyNever(
      () => repository.flagContent(
        contentId: any(named: 'contentId'),
        contentType: any(named: 'contentType'),
        reason: any(named: 'reason'),
        additionalDetails: any(named: 'additionalDetails'),
        token: any(named: 'token'),
      ),
    );
  });

  testWidgets('shows rate limit message on 429', (tester) async {
    final repository = _MockModerationRepository();
    await tester.binding.setSurfaceSize(const Size(1200, 900));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    when(
      () => repository.flagContent(
        contentId: 'post-1',
        contentType: 'post',
        reason: any(named: 'reason'),
        additionalDetails: any(named: 'additionalDetails'),
        token: 'token',
      ),
    ).thenThrow(
      const ModerationException(
        'Too many moderation requests. Please wait before trying again.',
        code: 'RATE_LIMITED',
        statusCode: 429,
      ),
    );

    await tester.pumpWidget(
      _buildPostActions(repository: repository, token: 'token'),
    );

    await tester.tap(find.text('Report'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Submit Report'));
    await tester.pumpAndSettle();

    expect(
      find.text('Too many reports. Please wait before reporting again.'),
      findsOneWidget,
    );
  });
}
