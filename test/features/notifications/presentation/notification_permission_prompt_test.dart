import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/features/notifications/presentation/notification_permission_prompt.dart';

import 'package:permission_handler_platform_interface/permission_handler_platform_interface.dart';

class _PermissionRequest extends PermissionHandlerPlatform {
  _PermissionRequest(this.status);
  final PermissionStatus status;
  int calls = 0;
  @override
  Future<Map<Permission, PermissionStatus>> requestPermissions(
    List<Permission> permissions,
  ) async {
    calls++;
    expect(permissions, [Permission.notification]);
    return {Permission.notification: status};
  }
}

void main() {
  group('NotificationPermissionPrompt', () {
    testWidgets('should display hero section and benefits', (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          child: MaterialApp(
            home: NotificationPermissionPrompt(
              onPermissionGranted: () {},
              onPermissionDenied: () {},
            ),
          ),
        ),
      );

      await tester.pumpAndSettle();

      // Verify hero section
      expect(find.text('Stay Connected'), findsOneWidget);

      // Verify benefit items
      expect(find.text('Social Updates'), findsOneWidget);
      expect(find.text('Security Alerts'), findsOneWidget);
      expect(find.text('Full Control'), findsOneWidget);

      // Verify action buttons
      expect(find.text('Enable Notifications'), findsOneWidget);
      expect(find.text('Not Now'), findsOneWidget);
    });

    for (final status in [
      PermissionStatus.granted,
      PermissionStatus.provisional,
      PermissionStatus.restricted,
      PermissionStatus.permanentlyDenied,
    ]) {
      testWidgets(
        'enabling notifications reports only the platform decision for $status',
        (tester) async {
          final original = PermissionHandlerPlatform.instance;
          addTearDown(() => PermissionHandlerPlatform.instance = original);
          final service = _PermissionRequest(status);
          PermissionHandlerPlatform.instance = service;
          final outcomes = <bool>[];
          await tester.pumpWidget(
            ProviderScope(
              child: MaterialApp(
                home: NotificationPermissionPrompt(
                  onPermissionGranted: () => outcomes.add(true),
                  onPermissionDenied: () => outcomes.add(false),
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          await tester.ensureVisible(find.text('Enable Notifications'));
          await tester.pumpAndSettle();
          await tester.tap(find.text('Enable Notifications'));
          await tester.pumpAndSettle();
          expect(service.calls, 1);
          expect(outcomes, [
            status == PermissionStatus.granted ||
                status == PermissionStatus.provisional,
          ]);
        },
      );
    }
    testWidgets('should call onPermissionDenied when user taps Not Now', (
      tester,
    ) async {
      bool permissionDenied = false;

      await tester.pumpWidget(
        ProviderScope(
          child: MaterialApp(
            home: NotificationPermissionPrompt(
              onPermissionGranted: () {},
              onPermissionDenied: () {
                permissionDenied = true;
              },
            ),
          ),
        ),
      );

      await tester.pumpAndSettle();

      // Scroll to make "Not Now" button visible
      await tester.ensureVisible(find.text('Not Now'));
      await tester.pumpAndSettle();

      // Tap "Not Now" button
      await tester.tap(find.text('Not Now'));
      await tester.pumpAndSettle();

      expect(permissionDenied, isTrue);
    });
  });
}
