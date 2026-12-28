import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/application/auth_session_revision.dart';
import 'package:lythaus/features/auth/domain/user.dart';
import 'package:lythaus/features/profile/application/profile_providers.dart';
import 'package:lythaus/features/profile/domain/public_user.dart';
import 'package:lythaus/features/profile/domain/owner_profile.dart';
import 'package:lythaus/features/support/support_feedback_config.dart';
import 'package:lythaus/state/providers/settings_providers.dart';
import 'package:lythaus/ui/screens/profile/settings_screen.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class _MockDio extends Mock implements Dio {}

void main() {
  for (final target in {
    'Account security': '/settings/security',
    'Privacy and your data': '/settings/privacy',
    'Notification settings': '/settings/notifications',
    'Notifications': '/notifications',
  }.entries) {
    testWidgets(
      'Settings navigation routes ${target.key} with appropriate return context',
      (tester) async {
        final router = GoRouter(
          initialLocation: '/settings?return=profile',
          routes: [
            GoRoute(
              path: '/settings',
              builder: (_, __) => const SettingsScreen(),
            ),
            GoRoute(
              path: target.value,
              builder: (_, __) => const Scaffold(body: Text('Destination')),
            ),
          ],
        );
        addTearDown(router.dispose);
        await tester.pumpWidget(
          ProviderScope(child: MaterialApp.router(routerConfig: router)),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text(target.key));
        await tester.pumpAndSettle();
        expect(find.text('Destination'), findsOneWidget);
        expect(
          router.routeInformationProvider.value.uri.toString(),
          target.value == '/notifications'
              ? target.value
              : '${target.value}?return=profile',
        );
      },
    );
  }
  for (final route in {
    'Privacy and your data':
        'Sign in to manage your data and privacy requests.',
    'Notification settings': 'Sign in to manage notifications.',
    'Notifications': 'Sign in to view your notifications.',
  }.entries) {
    testWidgets(
      'guest settings open the protected ${route.key} screen without a router',
      (tester) async {
        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              guestModeProvider.overrideWith((_) => true),
              currentUserProvider.overrideWithValue(null),
            ],
            child: const MaterialApp(home: SettingsScreen()),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text(route.key));
        await tester.pumpAndSettle();
        expect(find.text(route.value), findsOneWidget);
        await tester.pageBack();
        await tester.pumpAndSettle();
        expect(find.text('Account security'), findsOneWidget);
      },
    );
  }
  testWidgets(
    'guest settings open the local editor and report a failed help launch',
    (tester) async {
      const channel = MethodChannel('plugins.flutter.io/url_launcher');
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        channel,
        (_) async => false,
      );
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          channel,
          null,
        ),
      );
      await tester.binding.setSurfaceSize(const Size(850, 1850));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        ProviderScope(
          overrides: [guestModeProvider.overrideWith((_) => true)],
          child: const MaterialApp(home: SettingsScreen()),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Personalise Discovery'));
      await tester.pumpAndSettle();
      expect(find.textContaining('guest session'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.text('Help and support'));
      await tester.pumpAndSettle();
      expect(
        find.text('Visit lythaus.co/contact for account help.'),
        findsOneWidget,
      );
    },
  );
  testWidgets('security and privacy precede notification controls', (
    tester,
  ) async {
    await tester.pumpWidget(
      const ProviderScope(child: MaterialApp(home: SettingsScreen())),
    );
    await tester.pumpAndSettle();
    final security = tester.getTopLeft(find.text('Account security')).dy;
    final privacy = tester.getTopLeft(find.text('Privacy and your data')).dy;
    final notifications = tester.getTopLeft(find.text('Notifications')).dy;
    expect(security, lessThan(privacy));
    expect(privacy, lessThan(notifications));
    final semantics = tester.ensureSemantics();
    await tester.pump();
    expect(
      tester
          .getSemantics(find.text('Account'))
          .getSemanticsData()
          .flagsCollection
          .isHeader,
      isTrue,
    );
    semantics.dispose();
  });

  setUp(() => FlutterSecureStorage.setMockInitialValues({}));
  setUpAll(() {
    registerFallbackValue(RequestOptions(path: '/api/users/me'));
    registerFallbackValue(Options());
    registerFallbackValue(CancelToken());
  });

  testWidgets(
    'authenticated Settings expose distinct private support entry points',
    (tester) async {
      final user = User(
        id: 'u-support',
        email: 'support@lythaus.app',
        role: UserRole.user,
        tier: UserTier.bronze,
        reputationScore: 0,
        createdAt: DateTime(2025, 1, 1),
        lastLoginAt: DateTime(2025, 1, 2),
      );
      final source = StateController<Object?>(user);
      addTearDown(source.dispose);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authSessionRevisionProvider.overrideWith(
              (ref) => AuthSessionRevision(source),
            ),
            currentUserProvider.overrideWithValue(user),
            ownerProfileProvider.overrideWith(
              (ref) async => OwnerProfile(
                user: PublicUser(
                  id: user.id,
                  displayName: 'Synthetic support member',
                  tier: 'free',
                  trustPassportVisibility: 'private',
                ),
                moderationState: 'active',
                publicVisibility: false,
              ),
            ),
          ],
          child: const MaterialApp(home: SettingsScreen()),
        ),
      );
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('Report a problem'),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.scrollUntilVisible(
        find.text('Help improve Lythaus'),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('Report a problem'), findsOneWidget);
      expect(find.text('Help improve Lythaus'), findsOneWidget);
      expect(
        find.text('Send a private bug report and follow its history'),
        findsOneWidget,
      );
      expect(
        find.text('Share a private idea and follow its history'),
        findsOneWidget,
      );
    },
    skip: !supportFeedbackEnabled,
  );

  testWidgets('SettingsScreen saves separate guest preferences explicitly', (
    tester,
  ) async {
    final container = ProviderContainer();
    addTearDown(container.dispose);

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: const MaterialApp(home: SettingsScreen()),
      ),
    );
    await tester.pumpAndSettle();

    final leftHandedTile = find.widgetWithText(
      SwitchListTile,
      'Left-handed mode (mirror nav)',
    );
    final swipeTile = find.widgetWithText(
      SwitchListTile,
      'Swipe between feeds and profile tabs',
    );

    expect(tester.widget<SwitchListTile>(leftHandedTile).value, isFalse);
    expect(tester.widget<SwitchListTile>(swipeTile).value, isTrue);

    await tester.tap(leftHandedTile);
    await tester.ensureVisible(swipeTile);
    await tester.pumpAndSettle();
    await tester.tap(swipeTile);
    await tester.pumpAndSettle();

    expect(container.read(settingsProvider).leftHandedMode, isFalse);
    final save = find.text('Save preferences');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();

    final state = container.read(settingsProvider);
    expect(state.leftHandedMode, isTrue);
    expect(state.horizontalSwipeEnabled, isFalse);
    expect(state.hapticsEnabled, isTrue);
    expect(find.widgetWithText(SwitchListTile, 'Haptics'), findsNothing);
    expect(
      find.text('Haptic feedback is not available in this app yet.'),
      findsOneWidget,
    );
    expect(
      find.text('Sign in to manage what others see on your Trust Passport.'),
      findsOneWidget,
    );
  });

  testWidgets('authenticated users can update trust visibility', (
    tester,
  ) async {
    final dio = _MockDio();
    var visibility = 'public_minimal';
    when(
      () => dio.patch<Map<String, dynamic>>(
        '/api/users/me',
        data: any(named: 'data'),
        cancelToken: any(named: 'cancelToken'),
        options: any(named: 'options'),
      ),
    ).thenAnswer((_) async {
      visibility = 'private';
      return Response<Map<String, dynamic>>(
        data: {
          'user': {
            'id': 'u1',
            'displayName': 'Lythaus User',
            'moderationState': 'under_review',
            'publicVisibility': false,
            'trustPassportVisibility': visibility,
          },
        },
        statusCode: 200,
        requestOptions: RequestOptions(path: '/api/users/me'),
      );
    });

    final user = User(
      id: 'u1',
      email: 'u1@lythaus.app',
      role: UserRole.user,
      tier: UserTier.bronze,
      reputationScore: 0,
      createdAt: DateTime(2025, 1, 1),
      lastLoginAt: DateTime(2025, 1, 2),
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          secureDioProvider.overrideWithValue(dio),
          authSessionRevisionProvider.overrideWith(
            (ref) => AuthSessionRevision(StateController<User?>(user)),
          ),
          currentUserProvider.overrideWithValue(user),
          jwtProvider.overrideWith((ref) async => 'token'),
          ownerProfileProvider.overrideWith(
            (ref) async => OwnerProfile(
              user: PublicUser(
                id: 'u1',
                displayName: 'Lythaus User',
                tier: 'free',
                trustPassportVisibility: visibility,
              ),
              moderationState: 'under_review',
              publicVisibility: false,
            ),
          ),
        ],
        child: const MaterialApp(home: SettingsScreen()),
      ),
    );
    await tester.pumpAndSettle();

    final privateOption = find.text('Private');
    await tester.scrollUntilVisible(
      privateOption,
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await Scrollable.ensureVisible(
      tester.element(privateOption),
      alignment: 0.5,
    );
    await tester.pumpAndSettle();
    expect(privateOption.hitTestable(), findsOneWidget);
    await tester.tap(privateOption);
    await tester.pumpAndSettle();

    verify(
      () => dio.patch<Map<String, dynamic>>(
        '/api/users/me',
        data: {'trustPassportVisibility': 'private'},
        cancelToken: any(named: 'cancelToken'),
        options: any(named: 'options'),
      ),
    ).called(1);

    final container = ProviderScope.containerOf(
      tester.element(find.byType(SettingsScreen)),
    );
    expect(
      container
          .read(ownerProfileProvider)
          .valueOrNull
          ?.user
          .trustPassportVisibility,
      'private',
    );
  });

  testWidgets(
    'shows rate limit message when trust visibility update is throttled',
    (tester) async {
      final dio = _MockDio();
      when(
        () => dio.patch<Map<String, dynamic>>(
          '/api/users/me',
          data: any(named: 'data'),
          cancelToken: any(named: 'cancelToken'),
          options: any(named: 'options'),
        ),
      ).thenThrow(
        DioException(
          requestOptions: RequestOptions(path: '/api/users/me'),
          response: Response<Map<String, dynamic>>(
            data: const {'error': 'rate_limited', 'retry_after_seconds': 30},
            statusCode: 429,
            requestOptions: RequestOptions(path: '/api/users/me'),
          ),
          type: DioExceptionType.badResponse,
        ),
      );

      final user = User(
        id: 'u1',
        email: 'u1@lythaus.app',
        role: UserRole.user,
        tier: UserTier.bronze,
        reputationScore: 0,
        createdAt: DateTime(2025, 1, 1),
        lastLoginAt: DateTime(2025, 1, 2),
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            secureDioProvider.overrideWithValue(dio),
            authSessionRevisionProvider.overrideWith(
              (ref) => AuthSessionRevision(StateController<User?>(user)),
            ),
            currentUserProvider.overrideWithValue(user),
            jwtProvider.overrideWith((ref) async => 'token'),
            ownerProfileProvider.overrideWith(
              (ref) async => const OwnerProfile(
                user: PublicUser(
                  id: 'u1',
                  displayName: 'Lythaus User',
                  tier: 'free',
                  trustPassportVisibility: 'public_minimal',
                ),
                moderationState: 'under_review',
                publicVisibility: false,
              ),
            ),
          ],
          child: const MaterialApp(home: SettingsScreen()),
        ),
      );
      await tester.pumpAndSettle();

      final privateOption = find.text('Private');
      await tester.scrollUntilVisible(
        privateOption,
        300,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      await Scrollable.ensureVisible(
        tester.element(privateOption),
        alignment: 0.5,
      );
      await tester.pumpAndSettle();
      expect(privateOption.hitTestable(), findsOneWidget);
      await tester.tap(privateOption);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      expect(
        find.text('Too many profile updates. Please wait before trying again.'),
        findsOneWidget,
      );
    },
  );
}
