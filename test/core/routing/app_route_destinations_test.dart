import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/core/routing/app_router.dart';
import 'package:lythaus/features/feed/presentation/discovery_settings_screen.dart';
import 'package:lythaus/features/fellowship/fellowship_screen.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lythaus/ui/screens/home/feed_search_screen.dart';
import 'package:lythaus/ui/screens/home/trending_feed_screen.dart';
import 'package:lythaus/features/notifications/presentation/notifications_screen.dart';
import 'package:lythaus/features/privacy/privacy_settings_screen.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/presentation/invite_redeem_screen.dart';
import 'package:lythaus/features/feed/presentation/post_detail_screen.dart';
import 'package:lythaus/features/moderation/presentation/moderation_console/moderation_console_screen.dart';
import 'package:lythaus/features/moderation/presentation/screens/appeal_history_screen.dart';
import 'package:lythaus/features/notifications/presentation/notifications_settings_screen.dart';
import 'package:lythaus/ui/screens/adaptive_shell.dart';
import 'package:lythaus/ui/screens/profile/profile_screen.dart';
import 'package:lythaus/ui/screens/profile/optional_profile_screen.dart';
import 'package:lythaus/ui/screens/profile/settings_screen.dart';
import 'package:lythaus/ui/screens/profile/account_security_screen.dart';
import 'package:lythaus/ui/components/reading_pane.dart';
import 'package:lythaus/features/authenticity/beta_screen.dart';
import 'package:lythaus/features/authenticity/alpha_screen.dart';
import 'package:lythaus/features/support/support_feedback_config.dart';
import 'package:lythaus/features/support/presentation/support_feedback_screen.dart';
import '../../helpers/feed_session.dart';

void main() {
  testWidgets(
    'matched links carry the right path, tab and query into their destinations',
    (tester) async {
      final container = ProviderContainer(
        overrides: [
          authStateProvider.overrideWith(
            (ref) => FeedTestAuth(feedTestUser('member')),
          ),
        ],
      );
      addTearDown(container.dispose);
      final config = container.read(appRouterProvider).configuration;
      await tester.pumpWidget(const SizedBox());
      final context = tester.element(find.byType(SizedBox));
      (GoRoute, GoRouterState) match(String path) {
        final list = config.findMatch(Uri.parse(path));
        expect(list.error, isNull, reason: path);
        final match = list.last;
        return (match.route, match.buildState(config, list));
      }

      Widget destination(String path) {
        final (route, state) = match(path);
        return route.builder!(context, state);
      }

      for (final (i, tab) in [
        'home',
        'create',
        'profile',
        'rewards',
        'search',
        'notifications',
      ].indexed) {
        final shell =
            destination('/?tab=$tab&feed=custom&q=on%20foot') as AdaptiveShell;
        expect(shell.initialIndex, i, reason: tab);
        expect(shell.initialFeedId, 'custom');
        expect(shell.initialSearchQuery, 'on foot');
      }
      final (rewards, state) = match('/rewards?tab=profile&feed=local');
      final redirect = Uri.parse((await rewards.redirect!(context, state))!);
      expect(redirect.path, '/');
      expect(redirect.queryParameters, {'tab': 'rewards', 'feed': 'local'});
      final post = destination('/post/123?commentId=42') as PostDetailScreen;
      expect(post.postId, '123');
      expect(post.initialCommentId, '42');
      expect((destination('/user/writer') as ProfileScreen).userId, 'writer');
      expect(
        (destination('/reports/abc') as FellowshipReportScreen).reportId,
        'abc',
      );
      expect(
        (destination('/search?q=urban+life') as FeedSearchScreen).initialQuery,
        'urban life',
      );
      expect(
        (destination('/settings') as ReadingPane).child,
        isA<SettingsScreen>(),
      );
      expect(
        destination('/settings/discovery'),
        isA<DiscoverySettingsScreen>(),
      );
      expect(destination('/settings/privacy'), isA<PrivacySettingsScreen>());
      expect(destination('/settings/security'), isA<AccountSecurityScreen>());
      expect(
        destination('/settings/notifications'),
        isA<NotificationsSettingsScreen>(),
      );
      if (supportFeedbackEnabled) {
        for (final subpath in ['', '/problems', '/suggestions']) {
          final support =
              destination('/settings/support$subpath') as SupportFeedbackScreen;
          expect(
            support.initialKind,
            subpath == '/suggestions' ? 'suggestion' : 'problem',
          );
        }
      } else {
        expect(
          config.findMatch(Uri.parse('/settings/support')).error,
          isNotNull,
        );
      }
      expect(destination('/moderation'), isA<ModerationConsoleScreen>());
      expect(destination('/moderation/appeal'), isA<AppealHistoryScreen>());
      expect(
        destination('/authenticity'),
        isA<AuthenticityPrivateAlphaScreen>(),
      );
      expect(destination('/authenticity-beta'), isA<AuthenticityBetaScreen>());
      expect(destination('/trending'), isA<TrendingFeedScreen>());
      expect(destination('/notifications'), isA<NotificationsScreen>());
      String? invite(String path) =>
          (destination(path) as InviteRedeemScreen).inviteCode;
      expect(invite('/invite/test-code'), 'test-code');
      expect(invite('/invite#token=signed%2Bcode'), 'signed+code');
      expect(invite('/invite#token='), isNull);
      expect(invite('/invite?token=discarded'), isNull);
      final profile =
          destination('/profile/setup?returnTo=https%3A%2F%2Fexample.org')
              as OptionalProfileScreen;
      expect(profile.returnTo, '/');
    },
  );

  test('optional setup preserves a requested comment deep link', () {
    const target = '/post/123?commentId=456';
    final route = resolveAppRedirect(
      matchedLocation: '/post/123',
      user: feedTestUser('reader'),
      isGuest: false,
      profileSetupRequested: true,
      requestedUri: Uri.parse(target),
    );
    expect(Uri.parse(route!).queryParameters['returnTo'], target);
  });
}
