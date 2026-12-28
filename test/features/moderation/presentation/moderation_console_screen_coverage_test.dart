import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';

import 'package:lythaus/core/analytics/analytics_client.dart';
import 'package:lythaus/core/analytics/analytics_providers.dart';
import 'package:lythaus/core/providers/repository_providers.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/application/auth_service.dart';
import 'package:lythaus/features/auth/domain/user.dart';
import 'package:lythaus/features/moderation/domain/moderation_audit_entry.dart';
import 'package:lythaus/features/moderation/domain/moderation_filters.dart';
import 'package:lythaus/features/moderation/domain/moderation_queue_item.dart';
import 'package:lythaus/features/moderation/domain/moderation_repository.dart';
import 'package:lythaus/features/moderation/presentation/moderation_console/moderation_console_screen.dart';

class _MockAnalytics extends Mock implements AnalyticsClient {}

class _MockRepo extends Mock implements ModerationRepository {}

class _MockAuthService extends Mock implements AuthService {}

User _adminUser() => User(
  id: 'u1',
  email: 'admin@test.com',
  role: UserRole.admin,
  tier: UserTier.gold,
  reputationScore: 100,
  createdAt: DateTime(2024),
  lastLoginAt: DateTime(2024),
);

void main() {
  setUpAll(() {
    registerFallbackValue(const ModerationFilters());
    registerFallbackValue(const ModerationAuditSearchFilters());
  });

  Widget buildScreen({
    required _MockAnalytics analytics,
    required _MockRepo repo,
    required _MockAuthService authService,
  }) {
    return ProviderScope(
      overrides: [
        analyticsClientProvider.overrideWithValue(analytics),
        moderationRepositoryProvider.overrideWithValue(repo),
        jwtProvider.overrideWith((ref) async => 'tok'),
        enhancedAuthServiceProvider.overrideWithValue(authService),
      ],
      child: const MaterialApp(home: ModerationConsoleScreen()),
    );
  }

  testWidgets('renders all three tabs when user is admin', (tester) async {
    final analytics = _MockAnalytics();
    final repo = _MockRepo();
    final authService = _MockAuthService();

    when(
      () => analytics.logEvent(any(), properties: any(named: 'properties')),
    ).thenAnswer((_) async {});
    when(() => analytics.logEvent(any())).thenAnswer((_) async {});
    when(
      () => authService.getCurrentUser(),
    ).thenAnswer((_) async => _adminUser());

    when(
      () => repo.fetchModerationQueue(
        page: any(named: 'page'),
        pageSize: any(named: 'pageSize'),
        filters: any(named: 'filters'),
        token: any(named: 'token'),
      ),
    ).thenAnswer(
      (_) async => const ModerationQueueResponse(
        items: [],
        pagination: ModerationQueuePagination(
          page: 1,
          pageSize: 20,
          total: 0,
          hasMore: false,
        ),
      ),
    );
    when(
      () => repo.searchAudit(
        filters: any(named: 'filters'),
        token: any(named: 'token'),
      ),
    ).thenAnswer(
      (_) async => const ModerationAuditResponse(
        entries: [],
        pagination: ModerationAuditPagination(
          page: 1,
          pageSize: 20,
          total: 0,
          hasMore: false,
        ),
      ),
    );

    tester.view.physicalSize = const Size(1200, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() => tester.view.resetPhysicalSize());

    await tester.pumpWidget(
      buildScreen(analytics: analytics, repo: repo, authService: authService),
    );
    await tester.pumpAndSettle();

    expect(find.text('Queue'), findsAtLeastNWidgets(1));
    expect(find.text('Audit'), findsAtLeastNWidgets(1));
    expect(find.text('Insights'), findsAtLeastNWidgets(1));
    expect(find.text('Moderation Console'), findsOneWidget);
  });

  testWidgets(
    'Insights combine date, category and tier while keeping audit decisions independent',
    (tester) async {
      final analytics = _MockAnalytics();
      final repo = _MockRepo();
      final authService = _MockAuthService();

      when(
        () => analytics.logEvent(any(), properties: any(named: 'properties')),
      ).thenAnswer((_) async {});
      when(() => analytics.logEvent(any())).thenAnswer((_) async {});
      when(
        () => authService.getCurrentUser(),
      ).thenAnswer((_) async => _adminUser());
      when(
        () => repo.fetchModerationQueue(
          page: any(named: 'page'),
          pageSize: any(named: 'pageSize'),
          filters: any(named: 'filters'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async => ModerationQueueResponse(
          items: [
            for (final (i, days) in [1, 2, 10].indexed)
              ModerationQueueItem.fromJson({
                'id': 'case-$i',
                'type': i == 0 ? 'appeal' : 'flag',
                'contentType': i == 1 ? 'video' : 'post',
                'tier': i == 0 ? 'gold' : 'silver',
                'createdAt': DateTime.now()
                    .subtract(Duration(days: days))
                    .toIso8601String(),
              }),
          ],
          pagination: const ModerationQueuePagination(
            page: 1,
            pageSize: 20,
            total: 3,
            hasMore: false,
          ),
        ),
      );
      when(
        () => repo.searchAudit(
          filters: any(named: 'filters'),
          token: any(named: 'token'),
        ),
      ).thenAnswer(
        (_) async => ModerationAuditResponse(
          entries: [
            for (final action in ['blocked', 'restored'])
              ModerationAuditEntry(
                id: action,
                caseId: 'case',
                timestamp: DateTime.now(),
                actorId: 'reviewer',
                actorRole: 'admin',
                action: ModerationAuditActionType.decision,
                details: action,
              ),
          ],
          pagination: const ModerationAuditPagination(
            page: 1,
            pageSize: 20,
            total: 2,
            hasMore: false,
          ),
        ),
      );

      tester.view.physicalSize = const Size(1200, 2400);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      await tester.pumpWidget(
        buildScreen(analytics: analytics, repo: repo, authService: authService),
      );
      await tester.pumpAndSettle();

      // Switch to Insights tab
      await tester.tap(find.text('Insights'));
      await tester.pumpAndSettle();

      expect(find.text('Operational insights'), findsOneWidget);
      expect(find.textContaining('Track moderation load'), findsOneWidget);
      void metric(String label, String expected) {
        final column = find
            .ancestor(of: find.text(label), matching: find.byType(Column))
            .first;
        expect(
          find.descendant(of: column, matching: find.text(expected)),
          findsOneWidget,
          reason: label,
        );
      }

      Future<void> choose(Finder menu, String option) async {
        await tester.tap(menu);
        await tester.pumpAndSettle();
        await tester.tap(find.text(option).last);
        await tester.pumpAndSettle();
      }

      metric('Queue size', '2');
      metric('Avg latency', '36.0h');
      metric('Upheld', '1');
      metric('Overturned', '1');
      await choose(find.byType(DropdownButtonFormField<int>), 'Last 30 days');
      metric('Queue size', '3');
      await choose(find.byType(DropdownButtonFormField<String>).first, 'Post');
      metric('Queue size', '2');
      await choose(find.byType(DropdownButtonFormField<String>).last, 'Gold');
      metric('Queue size', '1');
      metric('Appeals', '1');
      metric('Flags', '0');
      metric('Overturned', '1');
      await tester
          .widget<RefreshIndicator>(find.byType(RefreshIndicator))
          .onRefresh();
      await tester.pumpAndSettle();
      metric('Queue size', '1');
    },
  );
}
