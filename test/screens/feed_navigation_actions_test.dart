import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/domain/user.dart';
import 'package:lythaus/features/moderation/presentation/moderation_console/moderation_console_screen.dart';
import 'package:lythaus/features/privacy/privacy_settings_screen.dart';
import 'package:lythaus/features/support/presentation/support_feedback_screen.dart';
import 'package:lythaus/features/support/support_feedback_config.dart';
import 'package:lythaus/screens/feed_screen.dart';
import 'package:lythaus/ui/components/lythaus_top_bar.dart';

import '../helpers/feed_session.dart';

Future<void> _feed(WidgetTester tester, User? user) async {
  await tester.binding.setSurfaceSize(const Size(820, 980));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        authStateProvider.overrideWith((_) => FeedTestAuth(user)),
        secureDioProvider.overrideWith(
          (_) => Dio()
            ..interceptors.add(
              InterceptorsWrapper(
                onRequest: (request, handler) => handler.resolve(
                  Response<Map<String, dynamic>>(
                    requestOptions: request,
                    data: {'items': <Object>[]},
                    statusCode: 200,
                  ),
                ),
              ),
            ),
        ),
      ],
      child: MaterialApp(theme: LythausTheme.light(), home: const FeedScreen()),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _drawerAction(WidgetTester tester, String name) async {
  await tester.tap(find.byIcon(Icons.person_outline));
  await tester.pumpAndSettle();
  await tester.tap(find.text(name));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 450));
}

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  for (final create in [false, true]) {
    testWidgets('compact feed header routes actions with create=$create', (
      tester,
    ) async {
      final actions = <String>[];
      await tester.pumpWidget(
        MaterialApp(
          theme: LythausTheme.light(),
          home: Scaffold(
            appBar: LythausTopBar(
              title: 'Headlines',
              showDivider: create,
              onAccountTap: () => actions.add('account'),
              onLogoTap: () => actions.add('controls'),
              onTitleTap: () => actions.add('title'),
              onSearchTap: () => actions.add('search'),
              onTrendingTap: () => actions.add('trending'),
              onCreateTap: create ? () => actions.add('create') : null,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byTooltip(create ? 'Search' : 'Create'), findsNothing);
      await tester.tap(find.byTooltip('Account menu'));
      await tester.tap(find.byTooltip('Feed controls'));
      await tester.tap(find.text('Headlines'));
      await tester.tap(find.byIcon(Icons.trending_up_outlined));
      await tester.tap(find.byTooltip(create ? 'Create' : 'Search'));
      await tester.pumpAndSettle();
      expect(actions, [
        'account',
        'controls',
        'title',
        'trending',
        create ? 'create' : 'search',
      ]);
    });
  }

  testWidgets('preview scroll appends the next numbered page', (tester) async {
    await _feed(tester, null);
    expect(find.textContaining('Lazy‑loaded post'), findsNothing);
    await tester.scrollUntilVisible(
      find.text('Lazy‑loaded post #20'),
      420,
      scrollable: find.byType(Scrollable).first,
      maxScrolls: 25,
    );
    await tester.pumpAndSettle();
    expect(find.text('Lazy‑loaded post #20'), findsOneWidget);
  });

  for (final guest in [true, false]) {
    testWidgets('preview interaction prompts only guests, guest=$guest', (
      tester,
    ) async {
      await _feed(tester, guest ? null : feedTestUser('member'));
      for (final icon in [
        Icons.thumb_down_alt_outlined,
        Icons.chat_bubble_outline,
        Icons.flag_outlined,
      ]) {
        await tester.tap(find.byIcon(icon).first);
        await tester.pumpAndSettle();
        expect(
          find.text('Sign in to like, comment, or report.'),
          guest ? findsOneWidget : findsNothing,
        );
        await tester.pump(const Duration(seconds: 3));
        await tester.pumpAndSettle();
      }
    });
  }

  for (final label in [
    'Sign Up',
    'Profile',
    'Notifications',
    'Settings',
    'Help & Support',
  ]) {
    testWidgets('preview drawer responds to $label', (tester) async {
      await _feed(tester, label == 'Sign Up' ? null : feedTestUser('member'));
      await _drawerAction(tester, label);
      if (label == 'Help & Support' && supportFeedbackEnabled) {
        expect(find.byType(SupportFeedbackScreen), findsOneWidget);
      } else {
        expect(find.text('$label is coming soon.'), findsOneWidget);
      }
      expect(find.byType(Drawer), findsNothing);
    });
  }

  testWidgets('preview member opens privacy settings', (tester) async {
    await _feed(tester, feedTestUser('member'));
    await _drawerAction(tester, 'Privacy Settings');
    expect(find.byType(PrivacySettingsScreen), findsOneWidget);
  });

  testWidgets('preview moderator opens the queue', (tester) async {
    await _feed(
      tester,
      feedTestUser('staff').copyWith(role: UserRole.moderator),
    );
    await _drawerAction(tester, 'Moderation Queue');
    expect(find.byType(ModerationConsoleScreen), findsOneWidget);
  });

  testWidgets(
    'confirmed sign out closes the drawer and removes member actions',
    (tester) async {
      await _feed(tester, feedTestUser('member'));
      await _drawerAction(tester, 'Sign Out');
      await tester.tap(
        find
            .descendant(
              of: find.byType(AlertDialog),
              matching: find.text('Sign Out'),
            )
            .last,
      );
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.byType(Drawer), findsNothing);
      await tester.tap(find.byIcon(Icons.person_outline));
      await tester.pumpAndSettle();
      expect(find.text('Sign In'), findsOneWidget);
      expect(find.text('Sign Out'), findsNothing);
    },
  );
}
