import 'dart:async';

import 'package:lythaus/features/notifications/application/notification_api_service.dart';
import 'package:lythaus/features/notifications/application/notification_providers.dart';
import 'package:lythaus/features/notifications/domain/notification_models.dart';
import 'package:lythaus/features/notifications/presentation/notifications_settings_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:lythaus/design_system/index.dart';

class MockNotificationApiService extends Mock
    implements NotificationApiService {
  @override
  bool get isCurrentSession => true;
}

Widget _buildTestWidget({required NotificationApiService api}) {
  return ProviderScope(
    overrides: [notificationApiServiceProvider.overrideWithValue(api)],
    child: const MaterialApp(home: NotificationsSettingsScreen()),
  );
}

Future<void> _scrollToDevices(WidgetTester tester) async {
  await tester.scrollUntilVisible(
    find.text('Devices'),
    200,
    scrollable: find.byType(Scrollable).first,
  );
  await tester.pumpAndSettle();
}

UserNotificationPreferences _samplePreferences() {
  return UserNotificationPreferences(
    userId: 'u1',
    timezone: 'UTC',
    quietHours: QuietHours.defaultQuietHours,
    categories: const CategoryPreferences(
      social: true,
      news: false,
      marketing: false,
    ),
    updatedAt: DateTime.utc(2024, 1, 1),
  );
}

UserDeviceToken _sampleDevice() {
  return UserDeviceToken(
    id: 'd1',
    userId: 'u1',
    deviceId: 'device-1',
    pushToken: 'token',
    platform: 'fcm',
    label: 'Pixel',
    createdAt: DateTime.utc(2024, 1, 1),
    lastSeenAt: DateTime.utc(2024, 1, 1, 1),
  );
}

void main() {
  setUpAll(() {
    registerFallbackValue(_samplePreferences());
  });

  group('NotificationsSettingsScreen', () {
    testWidgets(
      'device load can retry and failed revocation never confirms removal',
      (tester) async {
        final api = MockNotificationApiService();
        var attempts = 0;
        when(
          () => api.getPreferences(),
        ).thenAnswer((_) async => _samplePreferences());
        when(() => api.getDevices(activeOnly: true)).thenAnswer((_) async {
          if (++attempts == 1) throw StateError('offline');
          return [_sampleDevice()];
        });
        when(() => api.revokeDevice('d1')).thenThrow(StateError('offline'));
        await tester.binding.setSurfaceSize(const Size(800, 2000));
        addTearDown(() => tester.binding.setSurfaceSize(null));
        await tester.pumpWidget(_buildTestWidget(api: api));
        await tester.pumpAndSettle();
        expect(find.text('Unable to load devices.'), findsOneWidget);
        await tester.tap(find.text('Retry devices'));
        await tester.pumpAndSettle();
        expect(find.text('Pixel'), findsOneWidget);
        await tester.tap(find.text('Remove'));
        await tester.pumpAndSettle();
        expect(
          find.text('Unable to remove this device. Try again.'),
          findsOneWidget,
        );
        expect(find.text('Device removed'), findsNothing);
        verify(() => api.revokeDevice('d1')).called(1);
      },
    );
    for (final category in ['Social Updates', 'News & Updates']) {
      testWidgets(
        'category update keeps unrelated choices after a failed $category save',
        (tester) async {
          final api = MockNotificationApiService();
          when(
            () => api.getPreferences(),
          ).thenAnswer((_) async => _samplePreferences());
          when(
            () => api.getDevices(activeOnly: true),
          ).thenAnswer((_) async => []);
          when(
            () => api.updatePreferences(any()),
          ).thenThrow(StateError('offline'));
          await tester.pumpWidget(_buildTestWidget(api: api));
          await tester.pumpAndSettle();
          await tester.tap(find.widgetWithText(SwitchListTile, category));
          await tester.pumpAndSettle();
          final sent =
              verify(() => api.updatePreferences(captureAny())).captured.single
                  as UserNotificationPreferences;
          expect(sent.categories.marketing, false);
          expect(sent.categories.social, category != 'Social Updates');
          expect(sent.categories.news, category == 'News & Updates');
          expect(
            find.text('Unable to save preferences. Try again.'),
            findsOneWidget,
          );
          expect(find.text('Preferences updated'), findsNothing);
        },
      );
    }
    for (final dark in [false, true]) {
      testWidgets('quiet hours reflow at 320px and 200% in $dark theme', (
        tester,
      ) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = const Size(320, 900);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final api = MockNotificationApiService();
        when(
          () => api.getPreferences(),
        ).thenAnswer((_) async => _samplePreferences());
        when(
          () => api.getDevices(activeOnly: true),
        ).thenAnswer((_) async => [_sampleDevice()]);
        await tester.pumpWidget(
          ProviderScope(
            overrides: [notificationApiServiceProvider.overrideWithValue(api)],
            child: MaterialApp(
              theme: dark ? LythausTheme.dark() : LythausTheme.light(),
              builder: (context, child) => MediaQuery(
                data: MediaQuery.of(
                  context,
                ).copyWith(textScaler: const TextScaler.linear(2)),
                child: child!,
              ),
              home: const NotificationsSettingsScreen(),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(find.text('01'), 200);
        expect(tester.takeException(), isNull);
        final hours = find.byType(FilterChip);
        expect(hours, findsNWidgets(24));
        for (final element in hours.evaluate()) {
          final size = tester.getSize(find.byWidget(element.widget));
          expect(size.width, greaterThanOrEqualTo(48));
          expect(size.height, greaterThanOrEqualTo(48));
        }
        await _scrollToDevices(tester);
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('saving prevents duplicate preference requests', (
      tester,
    ) async {
      final api = MockNotificationApiService();
      final pending = Completer<UserNotificationPreferences>();
      when(
        () => api.getPreferences(),
      ).thenAnswer((_) async => _samplePreferences());
      when(() => api.getDevices(activeOnly: true)).thenAnswer((_) async => []);
      when(
        () => api.updatePreferences(any()),
      ).thenAnswer((_) => pending.future);
      await tester.pumpWidget(_buildTestWidget(api: api));
      await tester.pumpAndSettle();
      final toggle = tester.widget<SwitchListTile>(
        find.widgetWithText(SwitchListTile, 'Marketing'),
      );
      toggle.onChanged!(true);
      toggle.onChanged!(true);
      await tester.pump();
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      verify(() => api.updatePreferences(any())).called(1);
      pending.complete(_samplePreferences());
      await tester.pumpAndSettle();
      expect(find.text('Preferences updated'), findsOneWidget);
    });

    testWidgets('renders sections and device card', (tester) async {
      final api = MockNotificationApiService();
      when(
        () => api.getPreferences(),
      ).thenAnswer((_) async => _samplePreferences());
      when(
        () => api.getDevices(activeOnly: true),
      ).thenAnswer((_) async => [_sampleDevice()]);

      await tester.pumpWidget(_buildTestWidget(api: api));
      await tester.pumpAndSettle();

      expect(find.text('Categories'), findsOneWidget);
      expect(find.text('Quiet Hours'), findsOneWidget);

      await _scrollToDevices(tester);

      expect(find.text('Devices'), findsOneWidget);
      expect(find.text('Pixel'), findsOneWidget);
    });

    testWidgets('toggles category and shows success snackbar', (tester) async {
      final api = MockNotificationApiService();
      final prefs = _samplePreferences();
      final updated = prefs.copyWith(
        categories: prefs.categories.copyWith(marketing: true),
      );

      when(() => api.getPreferences()).thenAnswer((_) async => prefs);
      when(
        () => api.getDevices(activeOnly: true),
      ).thenAnswer((_) async => [_sampleDevice()]);
      when(() => api.updatePreferences(any())).thenAnswer((_) async => updated);

      await tester.pumpWidget(_buildTestWidget(api: api));
      await tester.pumpAndSettle();

      await tester.tap(find.widgetWithText(SwitchListTile, 'Marketing'));
      await tester.pumpAndSettle();

      verify(() => api.updatePreferences(any())).called(1);
      expect(find.text('Preferences updated'), findsOneWidget);
    });

    testWidgets('quiet hours toggle updates preferences', (tester) async {
      final api = MockNotificationApiService();
      final prefs = _samplePreferences();

      when(() => api.getPreferences()).thenAnswer((_) async => prefs);
      when(
        () => api.getDevices(activeOnly: true),
      ).thenAnswer((_) async => [_sampleDevice()]);
      when(() => api.updatePreferences(any())).thenAnswer((_) async => prefs);

      await tester.pumpWidget(_buildTestWidget(api: api));
      await tester.pumpAndSettle();

      await tester.scrollUntilVisible(
        find.text('01'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();

      await tester.tap(find.widgetWithText(FilterChip, '01'));
      await tester.pumpAndSettle();

      final sent =
          verify(() => api.updatePreferences(captureAny())).captured.single
              as UserNotificationPreferences;
      for (var hour = 0; hour < 24; hour++) {
        final previous = prefs.quietHours.isQuietAt(hour);
        expect(
          sent.quietHours.isQuietAt(hour),
          hour == 1 ? !previous : previous,
          reason: 'hour $hour',
        );
      }
    });

    testWidgets('removes device and shows snackbar', (tester) async {
      final api = MockNotificationApiService();
      var deviceCalls = 0;

      when(
        () => api.getPreferences(),
      ).thenAnswer((_) async => _samplePreferences());
      when(() => api.getDevices(activeOnly: true)).thenAnswer((_) async {
        deviceCalls++;
        if (deviceCalls == 1) {
          return [_sampleDevice()];
        }
        return [];
      });
      when(() => api.revokeDevice('d1')).thenAnswer((_) async {});

      await tester.pumpWidget(_buildTestWidget(api: api));
      await tester.pumpAndSettle();

      await _scrollToDevices(tester);

      await tester.tap(find.text('Remove'));
      await tester.pumpAndSettle();

      verify(() => api.revokeDevice('d1')).called(1);
      expect(find.text('Device removed'), findsOneWidget);
    });

    testWidgets('shows retry when preferences fail to load', (tester) async {
      final api = MockNotificationApiService();
      when(() => api.getPreferences()).thenThrow(Exception('boom'));
      when(
        () => api.getDevices(activeOnly: true),
      ).thenAnswer((_) async => [_sampleDevice()]);

      await tester.pumpWidget(_buildTestWidget(api: api));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();

      verify(() => api.getPreferences()).called(greaterThan(1));
    });

    testWidgets('shows empty devices message', (tester) async {
      final api = MockNotificationApiService();
      when(
        () => api.getPreferences(),
      ).thenAnswer((_) async => _samplePreferences());
      when(() => api.getDevices(activeOnly: true)).thenAnswer((_) async => []);

      await tester.pumpWidget(_buildTestWidget(api: api));
      await tester.pumpAndSettle();

      await _scrollToDevices(tester);

      expect(find.text('No devices registered'), findsOneWidget);
    });
  });
}
