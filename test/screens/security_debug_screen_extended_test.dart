// ignore_for_file: public_member_api_docs
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:lythaus/core/security/device_integrity_guard.dart';
import 'package:lythaus/core/security/device_security_service.dart';
import 'package:lythaus/core/security/security_overrides.dart';
import 'package:lythaus/screens/security_debug_screen.dart';

class _Guard extends Fake implements DeviceIntegrityGuard {
  @override
  Future<DeviceIntegrityDecision> evaluate(IntegrityUseCase useCase) async =>
      useCase == IntegrityUseCase.postContent
      ? DeviceIntegrityDecision.block('blocked')
      : DeviceIntegrityDecision.allow();
}

DeviceSecurityState _cleanState() => DeviceSecurityState(
  isRootedOrJailbroken: false,
  isEmulator: false,
  isDebugBuild: true,
  lastCheckedAt: DateTime(2024, 6, 1),
);

DeviceSecurityState _compromisedState() => DeviceSecurityState(
  isRootedOrJailbroken: true,
  isEmulator: true,
  isDebugBuild: true,
  lastCheckedAt: DateTime(2024, 6, 1),
);

Widget _buildApp(List<Override> overrides) {
  return ProviderScope(
    overrides: overrides,
    child: const MaterialApp(home: SecurityDebugScreen()),
  );
}

void main() {
  group('SecurityDebugScreen environment sections', () {
    testWidgets('renders top-level environment and device sections', (
      tester,
    ) async {
      await tester.pumpWidget(
        _buildApp([
          deviceSecurityStateProvider.overrideWith(
            (ref) async => _cleanState(),
          ),
        ]),
      );
      await tester.pumpAndSettle();

      // Top sections should be visible without scrolling
      expect(find.textContaining('Environment'), findsWidgets);
      expect(find.textContaining('Device Security'), findsOneWidget);
    });

    testWidgets('renders TLS and Mobile config after scrolling', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1200, 3000);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      await tester.pumpWidget(
        _buildApp([
          deviceSecurityStateProvider.overrideWith(
            (ref) async => _cleanState(),
          ),
        ]),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('TLS Pinning'), findsWidgets);
      expect(find.textContaining('Mobile Security'), findsWidgets);
      expect(find.textContaining('Security Overrides'), findsWidgets);
    });

    testWidgets('renders test controls in dev environment', (tester) async {
      tester.view.physicalSize = const Size(1200, 3000);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      await tester.pumpWidget(
        _buildApp([
          deviceIntegrityGuardProvider.overrideWithValue(_Guard()),
          deviceSecurityStateProvider.overrideWith(
            (ref) async => _cleanState(),
          ),
        ]),
      );
      await tester.pumpAndSettle();

      // Scroll all the way down to find test controls
      await tester.drag(find.byType(ListView), const Offset(0, -800));
      await tester.pumpAndSettle();

      expect(find.textContaining('Test Controls'), findsOneWidget);
      expect(find.text('Simulate Rooted Device'), findsOneWidget);
      expect(find.text('Simulate TLS Pin Mismatch'), findsOneWidget);
      for (final label in [
        'Simulate Rooted Device',
        'Simulate TLS Pin Mismatch',
      ]) {
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
        expect(
          tester
              .widget<SwitchListTile>(
                find.widgetWithText(SwitchListTile, label),
              )
              .value,
          isTrue,
        );
      }
      for (final label in ['Test TLS Pinning', 'Test Integrity Guard']) {
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
        expect(find.byType(AlertDialog), findsOneWidget);
        if (label == 'Test TLS Pinning') {
          expect(find.textContaining('Pin Count:'), findsOneWidget);
        } else {
          expect(find.text('Integrity Guard Test Results'), findsOneWidget);
        }
        await tester.tap(find.text('Close'));
        await tester.pumpAndSettle();
        expect(find.byType(AlertDialog), findsNothing);
      }
    });

    testWidgets('reports an unavailable device state', (tester) async {
      await tester.pumpWidget(
        _buildApp([
          deviceSecurityStateProvider.overrideWith(
            (ref) async => throw StateError('Unavailable'),
          ),
        ]),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('Unavailable'), findsOneWidget);
      expect(find.byType(SwitchListTile), findsNothing);
    });

    testWidgets('active QA overrides show duration and a reason', (
      tester,
    ) async {
      addTearDown(SecurityOverridesProvider.clear);
      SecurityOverridesProvider.set(
        SecurityOverrideConfig.forQa(
          reason: 'Synthetic fixture',
          relaxDeviceIntegrity: true,
          validFor: const Duration(hours: 2),
        ),
      );
      tester.view.physicalSize = const Size(1200, 3000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        _buildApp([
          deviceSecurityStateProvider.overrideWith(
            (ref) async => _cleanState(),
          ),
        ]),
      );
      await tester.pumpAndSettle();
      expect(find.text('QA: Synthetic fixture'), findsOneWidget);
      expect(find.text('2 hours'), findsOneWidget);
    });

    testWidgets('shows key value pairs for compromised device state', (
      tester,
    ) async {
      await tester.pumpWidget(
        _buildApp([
          deviceSecurityStateProvider.overrideWith(
            (ref) async => _compromisedState(),
          ),
        ]),
      );
      await tester.pumpAndSettle();

      expect(find.text('true'), findsWidgets);
    });

    testWidgets('loading state shows progress indicator', (tester) async {
      final neverComplete = Completer<DeviceSecurityState>();
      await tester.pumpWidget(
        _buildApp([
          deviceSecurityStateProvider.overrideWith(
            (ref) => neverComplete.future,
          ),
        ]),
      );
      // Just pump once so provider is still loading
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.byType(CircularProgressIndicator), findsOneWidget);
    });
  });
}
