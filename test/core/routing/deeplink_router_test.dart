import 'package:lythaus/core/routing/deeplink_router.dart';
import 'package:lythaus/features/moderation/presentation/moderation_console/moderation_console_screen.dart';
import 'package:lythaus/features/moderation/presentation/screens/appeal_history_screen.dart';
import 'package:lythaus/ui/screens/profile/profile_screen.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/presentation/invite_redeem_screen.dart';
import 'package:lythaus/features/feed/application/post_creation_providers.dart';
import 'package:lythaus/features/feed/domain/models.dart';
import 'package:lythaus/features/feed/domain/post_repository.dart';
import 'package:lythaus/features/feed/presentation/post_detail_screen.dart';
import 'package:lythaus/features/notifications/presentation/notifications_settings_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  Future<void> pumpRouterHost(
    WidgetTester tester, {
    List<Override> overrides = const [],
  }) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: overrides,
        child: const MaterialApp(home: Scaffold(body: Text('Home host'))),
      ),
    );
  }

  for (final (link, screen) in [
    ('/moderation/appeal', AppealHistoryScreen),
    ('/moderation', ModerationConsoleScreen),
    ('https://app.lythaus.co/user/reporter', ProfileScreen),
  ]) {
    testWidgets(
      'notification destination $link opens and returns to the host',
      (tester) async {
        await pumpRouterHost(tester);
        final context = tester.element(find.text('Home host'));
        final pending = DeeplinkRouter.navigate(context, link);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 350));
        expect(find.byType(screen), findsOneWidget);
        if (screen == ProfileScreen) {
          expect(
            tester.widget<ProfileScreen>(find.byType(ProfileScreen)).userId,
            'reporter',
          );
        }
        Navigator.of(context).pop();
        await tester.pumpAndSettle();
        await pending;
        expect(find.text('Home host'), findsOneWidget);
      },
    );
  }
  testWidgets('navigates to notification settings deep-link', (tester) async {
    await pumpRouterHost(tester);

    final context = tester.element(find.text('Home host'));
    DeeplinkRouter.navigate(context, '/settings/notifications');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.byType(NotificationsSettingsScreen), findsOneWidget);
  });

  testWidgets('navigates to invite redemption deep-link', (tester) async {
    await pumpRouterHost(tester);

    final context = tester.element(find.text('Home host'));
    DeeplinkRouter.navigate(context, '/invite/ABCD1234');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.byType(InviteRedeemScreen), findsOneWidget);
  });

  testWidgets('opens app invite fragment and prefills the one-time code', (
    tester,
  ) async {
    await pumpRouterHost(tester);
    const link = 'https://app.lythaus.co/invite#token=SYNTHETIC-INVITE';
    expect(DeeplinkRouter.canNavigate(link), isTrue);

    final context = tester.element(find.text('Home host'));
    DeeplinkRouter.navigate(context, link);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.byType(InviteRedeemScreen), findsOneWidget);
    expect(find.text('SYNTHETIC-INVITE'), findsOneWidget);
  });

  test('rejects invite link without an invitation token', () {
    expect(
      DeeplinkRouter.canNavigate('https://app.lythaus.co/invite'),
      isFalse,
    );
    expect(
      DeeplinkRouter.canNavigate('https://app.lythaus.co/invite#not-a-token'),
      isFalse,
    );
  });

  testWidgets('unknown deep-link does not navigate', (tester) async {
    await pumpRouterHost(tester);

    final context = tester.element(find.text('Home host'));
    DeeplinkRouter.navigate(context, '/unsupported/path');
    await tester.pump();

    expect(find.text('Home host'), findsOneWidget);
    expect(find.byType(Scaffold), findsOneWidget);
  });

  testWidgets('handleNotificationTap routes using deeplink payload', (
    tester,
  ) async {
    await pumpRouterHost(tester);

    final context = tester.element(find.text('Home host'));
    DeeplinkRouter.handleNotificationTap(context, const {
      'deeplink': '/settings/notifications',
    });
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.byType(NotificationsSettingsScreen), findsOneWidget);
  });

  testWidgets('navigates to post detail for lythaus post deep-link', (
    tester,
  ) async {
    await pumpRouterHost(
      tester,
      overrides: [
        postRepositoryProvider.overrideWithValue(_FakePostRepository()),
        jwtProvider.overrideWith((ref) async => null),
      ],
    );

    final context = tester.element(find.text('Home host'));
    DeeplinkRouter.navigate(context, 'lythaus://post/post-123');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.byType(PostDetailScreen), findsOneWidget);
  });

  testWidgets('navigates to post detail for comment deep-link with postId', (
    tester,
  ) async {
    await pumpRouterHost(
      tester,
      overrides: [
        postRepositoryProvider.overrideWithValue(_FakePostRepository()),
        jwtProvider.overrideWith((ref) async => null),
      ],
    );

    final context = tester.element(find.text('Home host'));
    DeeplinkRouter.navigate(
      context,
      'lythaus://comment/comment-789?postId=post-123',
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.byType(PostDetailScreen), findsOneWidget);
  });
}

class _FakePostRepository implements PostRepository {
  @override
  Future<CreatePostResult> createPost({
    required CreatePostRequest request,
    required String token,
  }) async {
    throw UnimplementedError();
  }

  @override
  Future<bool> deletePost({
    required String postId,
    required String token,
    String? idempotencyKey,
  }) async {
    throw UnimplementedError();
  }

  @override
  Future<Post> getPost({required String postId, String? token}) async {
    return Post(
      id: postId,
      authorId: 'user-1',
      authorUsername: 'lythaus_user',
      text: 'Deep-link test post',
      createdAt: DateTime.now(),
      timeline: const PostTrustTimeline(),
    );
  }

  @override
  Future<CreatePostResult> updatePost({
    required String postId,
    required UpdatePostRequest request,
    required String token,
  }) async {
    throw UnimplementedError();
  }
}
