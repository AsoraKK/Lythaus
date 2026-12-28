import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/application/auth_session_revision.dart';
import 'package:lythaus/features/auth/domain/user.dart';
import 'package:lythaus/features/fellowship/fellowship_screen.dart';
import 'package:lythaus/features/rewards/application/reward_providers.dart';
import 'package:lythaus/ui/screens/rewards/member_benefits_screen.dart';

final _owner = StateProvider<User?>(
  (ref) => User(
    id: 'member',
    email: 'synthetic@example.invalid',
    role: UserRole.user,
    tier: UserTier.bronze,
    reputationScore: 0,
    createdAt: DateTime.utc(2026),
    lastLoginAt: DateTime.utc(2026),
  ),
);
const _id = '019c4312-4444-7000-8000-000000000000';
typedef _Json = Map<String, dynamic>;

Widget _app(
  Widget child,
  _Json Function(RequestOptions) respond, {
  bool guest = false,
  int? Function(RequestOptions)? failure,
}) {
  final dio = Dio(BaseOptions(baseUrl: 'https://test.invalid'));
  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (request, handler) {
        final status = failure?.call(request);
        if (status != null) {
          handler.reject(
            DioException(
              requestOptions: request,
              response: Response<void>(
                requestOptions: request,
                statusCode: status,
              ),
            ),
          );
          return;
        }
        handler.resolve(
          Response<_Json>(
            requestOptions: request,
            statusCode: 200,
            data: respond(request),
          ),
        );
      },
    ),
  );
  return ProviderScope(
    overrides: [
      authSessionRevisionProvider.overrideWith(
        (ref) => AuthSessionRevision(ref.read(_owner.notifier)),
      ),
      currentUserProvider.overrideWith(
        (ref) => guest ? null : ref.watch(_owner),
      ),
      jwtProvider.overrideWith((ref) async => 'session'),
      secureDioProvider.overrideWithValue(dio),
    ],
    child: MaterialApp(home: child),
  );
}

const _status = <String, dynamic>{
  'specialties': ['Arts', 'Medicine'],
  'reports': <_Json>[],
  'assignments': <_Json>[],
};

void main() {
  Future<void> show(WidgetTester tester, Widget child) async {
    await tester.binding.setSurfaceSize(const Size(900, 2200));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(child);
    await tester.pumpAndSettle();
  }

  Future<void> press(WidgetTester tester, String label) async {
    await tester.ensureVisible(find.text(label));
    await tester.tap(find.text(label));
    await tester.pumpAndSettle();
  }

  testWidgets(
    'a declined application can be appealed with the same idempotency key after a failure',
    (tester) async {
      final attempts = <RequestOptions>[];
      var unavailable = true;
      await show(
        tester,
        _app(
          const FellowshipScreen(),
          (r) => r.method == 'POST'
              ? {'submitted': true}
              : {
                  ..._status,
                  'application': {
                    'id': _id,
                    'state': 'declined',
                    'feedback': ['Missing date'],
                  },
                },
          failure: (r) {
            if (unavailable) {
              unavailable = false;
              return 404;
            }
            if (r.method == 'POST') {
              attempts.add(r);
              if (attempts.length == 1) return 503;
            }
            return null;
          },
        ),
      );
      expect(find.text('Applications are not open yet.'), findsOneWidget);
      await press(tester, 'Retry');
      expect(find.text('Missing date'), findsOneWidget);
      await press(tester, 'Request a fresh review');
      await tester.enterText(
        find.byKey(const ValueKey('statement')),
        'The date is on page two.',
      );
      await press(tester, 'Submit for review');
      expect(
        find.textContaining('Unable to confirm submission'),
        findsOneWidget,
      );
      await press(tester, 'Submit for review');
      expect(attempts, hasLength(2));
      expect(attempts.last.path, '/fellowship/applications/$_id/appeal');
      expect(attempts.last.data, {'statement': 'The date is on page two.'});
      expect(
        attempts.first.headers['Idempotency-Key'],
        attempts.last.headers['Idempotency-Key'],
      );
    },
  );
  testWidgets('inactive credentials hide the report composer', (tester) async {
    await show(
      tester,
      _app(
        const FellowshipScreen(),
        (_) => {
          ..._status,
          'membership': {'state': 'inactive'},
        },
      ),
    );
    expect(find.text('Fellowship credentials are inactive.'), findsOneWidget);
    expect(find.text('Write a report'), findsNothing);
  });
  testWidgets(
    'an assigned specialist confirms independence before reviewing an appeal',
    (tester) async {
      RequestOptions? decision;
      await show(
        tester,
        _app(const FellowshipScreen(), (r) {
          if (r.method == 'POST') {
            decision = r;
            return {'recorded': true};
          }
          return {
            ..._status,
            'membership': {'state': 'active', 'specialty': 'Arts'},
            'assignments': [
              {
                'id': _id,
                'specialty': 'Arts',
                'appealStatement': 'See page two',
                'samples': [
                  {'title': 'Portfolio', 'url': 'https://example.invalid/work'},
                ],
              },
            ],
          };
        }),
      );
      expect(find.text('Write a report'), findsOneWidget);
      await press(tester, 'Appeal');
      expect(find.text('See page two'), findsOneWidget);
      expect(find.byType(SelectableText), findsOneWidget);
      await tester.enterText(
        find.byKey(const ValueKey('reason')),
        'The date and source are clearly labelled.',
      );
      await tester.tap(find.byType(Checkbox));
      await tester.pumpAndSettle();
      await press(tester, 'Recommend admission');
      expect(decision?.path, '/fellowship/applications/$_id/review');
      expect(decision?.data, {
        'outcome': 'accept',
        'independent': true,
        'reason': 'The date and source are clearly labelled.',
      });
    },
  );
  testWidgets(
    'public citations identify the released version and retain corrections',
    (tester) async {
      String? copied;
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String;
        }
        return null;
      });
      addTearDown(
        () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
      );
      var fail = true;
      await show(
        tester,
        _app(
          const FellowshipScreen(),
          (r) {
            if (r.path.endsWith('/me')) {
              return {
                ..._status,
                'membership': {'specialty': 'Arts', 'state': 'active'},
                'reports': [
                  {
                    'id': _id,
                    'title': 'Gallery',
                    'released': true,
                    'version': 2,
                  },
                ],
              };
            }
            return {
              'title': 'Gallery',
              'publishedAt': '2026-02-14T00:00:00Z',
              'version': 2,
              'specialty': 'Arts',
              'byline': 'Editor',
              'article': 'Report',
              'method': 'Interview',
              'correction': 'Revised date',
              'disclosures': 'None',
            };
          },
          failure: (r) {
            if (!r.path.endsWith('/me') && fail) {
              fail = false;
              return 503;
            }
            return null;
          },
        ),
      );
      await press(tester, 'Read report');
      await press(tester, 'Report unavailable. Retry');
      expect(find.text('Correction · Revised date'), findsOneWidget);
      await press(tester, 'Cite this report');
      expect(
        copied,
        'Editor. “Gallery”. Lythaus, 2026-02-14, version 2. https://app.lythaus.co/reports/$_id',
      );
      expect(find.text('Citation copied'), findsOneWidget);
    },
  );
  testWidgets(
    'writing and correcting a report preserve its source and revision',
    (tester) async {
      final posted = <RequestOptions>[];
      var fail = true;
      final report = {
        'id': _id,
        'title': 'Gallery',
        'version': 2,
        'released': true,
        'article': 'A report',
        'method': 'Interview',
        'disclosures': 'None',
        'sources': [
          {'title': 'Transcript', 'url': 'https://example.invalid/transcript'},
        ],
      };
      await show(
        tester,
        _app(
          const FellowshipScreen(),
          (r) {
            if (r.method == 'POST') {
              posted.add(r);
              return {'submitted': true};
            }
            if (r.path.endsWith('/$_id')) return report;
            return {
              ..._status,
              'membership': {'specialty': 'Arts', 'state': 'active'},
              'reports': [report],
            };
          },
          failure: (r) {
            if (r.path.endsWith('/$_id') && fail) {
              fail = false;
              return 503;
            }
            return null;
          },
        ),
      );
      await press(tester, 'Write a report');
      await press(tester, 'Add another link');
      expect(find.text('Source 2'), findsOneWidget);
      await press(tester, 'Remove last link');
      for (final field in {
        'title': 'A new report',
        'article': 'Summary',
        'method': 'Interview',
        'disclosures': 'None',
        'label0': 'Transcript',
        'url0': 'https://example.invalid/transcript',
      }.entries) {
        await tester.enterText(find.byKey(ValueKey(field.key)), field.value);
      }
      await tester.tap(find.byType(Checkbox));
      await tester.pumpAndSettle();
      await press(tester, 'Submit for checks');
      expect(posted.single.path, '/fellowship/reports');
      expect(posted.single.data['humanAuthored'], true);
      expect(posted.single.data['sources'], report['sources']);
      await press(tester, 'Submit correction');
      await press(tester, 'Submission unavailable. Retry');
      await tester.enterText(
        find.byKey(const ValueKey('correction')),
        'Updated the date',
      );
      await tester.tap(find.byType(Checkbox));
      await tester.pumpAndSettle();
      await press(tester, 'Submit for checks');
      expect(posted.last.path, '/fellowship/reports/$_id/corrections');
      expect(posted.last.data['previousVersion'], 2);
      expect(posted.last.data['correction'], 'Updated the date');
    },
  );
  testWidgets(
    'annual summary retries a mismatched year and keeps empty savings separate',
    (tester) async {
      var reads = 0;
      await show(
        tester,
        _app(
          const MemberBenefitsScreen(annual: true),
          (r) => {
            'year': ++reads == 1 ? 1900 : r.queryParameters['year'],
            'months': <Object?>[],
            'savings': <Object?>[],
          },
        ),
      );
      expect(
        find.text('This information is temporarily unavailable.'),
        findsOneWidget,
      );
      await press(tester, 'Refresh');
      expect(
        find.text('No verified savings recorded for this year.'),
        findsOneWidget,
      );
      expect(find.text('No confirmed monthly levels yet.'), findsOneWidget);
    },
  );
  testWidgets(
    'partner claims respect receipts, validity and foreground privacy',
    (tester) async {
      var ready = false, step = 0;
      final states = ['expired', 'consumed', 'unknown', 'issued', 'issued'];
      await show(
        tester,
        _app(const MemberBenefitsScreen(), (r) {
          if (r.method == 'POST') {
            final state = states[step++];
            return {
              'state': state,
              'token': 'private-claim',
              'expiresAt': DateTime.now()
                  .add(Duration(minutes: step == 4 ? -1 : 5))
                  .toUtc()
                  .toIso8601String(),
            };
          }
          if (r.path.endsWith('partner-links')) {
            return {
              'claimsEnabled': true,
              'links': [
                {
                  'id': _id,
                  'variantId': 'offer',
                  'partner': 'Gallery',
                  'title': 'Pass',
                  'disclosure': 'Membership only',
                  'active': true,
                },
              ],
              'receipts': [
                {
                  'partner': 'Gallery',
                  'title': 'Ticket',
                  'fulfilledAt': '2026-03-01T00:00:00Z',
                  'method': 'invoice',
                },
              ],
            };
          }
          return {
            'state': 'ready',
            'level': 3,
            'offers': [
              for (final status in [
                'selected',
                'locked',
                'dormant',
                'change_pending',
                'included',
              ])
                {
                  'id': status == 'selected' ? 'offer' : status,
                  'status': status,
                  'partner': 'Gallery',
                  'title': 'Pass',
                  'level': 2,
                  'regions': 'ZA',
                  'terms': 'Terms',
                  'termsVersion': 't1',
                  'endsAt': '2027-03-01T00:00:00Z',
                  'affiliateDisclosure': 'None',
                  'consentDisclosure': 'Optional',
                },
            ],
          };
        }, failure: (r) => ready ? null : 404),
      );
      expect(find.text('Partner offers are not open yet.'), findsOneWidget);
      ready = true;
      await press(tester, 'Refresh');
      expect(find.text('Membership only'), findsOneWidget);
      expect(find.text('2026-03-01 · Verified invoice'), findsOneWidget);
      expect(find.text('Included with your plan'), findsOneWidget);
      for (final message in [
        'This code has expired.',
        'The partner already verified this code.',
        'Unable to confirm this request. Check your account details.',
        'Unable to retrieve the current claim status.',
      ]) {
        await press(tester, 'Get single-use code');
        expect(find.text(message), findsOneWidget);
        expect(find.text('private-claim'), findsNothing);
      }
      await press(tester, 'Get single-use code');
      expect(find.text('private-claim'), findsOneWidget);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(find.text('private-claim'), findsNothing);
    },
  );
  testWidgets(
    'a new member can submit work without sharing an owner ID or reputation',
    (tester) async {
      RequestOptions? submission;
      await tester.pumpWidget(
        _app(const FellowshipScreen(), (request) {
          if (request.method == 'POST') {
            submission = request;
            return {'state': 'submitted'};
          }
          return {
            ..._status,
            if (submission != null)
              'application': {'state': 'submitted', 'specialty': 'Arts'},
          };
        }),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Apply to The Fellowship'));
      await tester.pumpAndSettle();
      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Arts').last);
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('label0')), 'Portfolio');
      await tester.enterText(
        find.byKey(const ValueKey('url0')),
        'https://artist.example/work',
      );
      await tester.ensureVisible(find.text('Submit for review'));
      await tester.tap(find.text('Submit for review'));
      await tester.pumpAndSettle();
      expect(submission?.path, '/fellowship/applications');
      expect(submission?.headers['Idempotency-Key'], isNotEmpty);
      expect(submission?.data, {
        'specialty': 'Arts',
        'samples': [
          {'title': 'Portfolio', 'url': 'https://artist.example/work'},
        ],
      });
      expect(find.textContaining('awaiting specialist review'), findsOneWidget);
    },
  );

  testWidgets(
    'a reviewer can recuse without voting and an author sees private holds',
    (tester) async {
      RequestOptions? submission;
      await tester.pumpWidget(
        _app(const FellowshipScreen(), (request) {
          if (request.method == 'POST') {
            submission = request;
            return {'recorded': true};
          }
          return {
            ..._status,
            'membership': {'specialty': 'Arts', 'state': 'active'},
            'reports': [
              {'title': 'Report', 'version': 1, 'released': false},
            ],
            'assignments': [
              if (submission == null)
                {'id': _id, 'specialty': 'Arts', 'samples': <_Json>[]},
            ],
          };
        }),
      );
      await tester.pumpAndSettle();
      expect(find.text('Write a report'), findsOneWidget);
      expect(find.textContaining('Held for checks'), findsOneWidget);
      expect(find.text('Read report'), findsNothing);
      await tester.drag(find.byType(ListView).first, const Offset(0, -280));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Application'));
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'Recommend admission'),
            )
            .onPressed,
        isNull,
      );
      await tester.ensureVisible(find.text('Recuse myself'));
      await tester.tap(find.text('Recuse myself'));
      await tester.pumpAndSettle();
      expect(submission?.data, {'outcome': 'recuse'});
    },
  );

  testWidgets(
    'private allocations are separate from verified payments and public views',
    (tester) async {
      await tester.pumpWidget(
        _app(const FellowshipScreen(), (request) {
          return {
            ..._status,
            'statements': [
              {
                'period': '2026-Q2',
                'rank': 1,
                'amountMinor': 3850,
                'currency': 'USD',
                'reconciled': false,
              },
              {
                'period': '2026-Q1',
                'rank': 2,
                'amountMinor': 1050,
                'currency': 'USD',
                'reconciled': true,
              },
            ],
          };
        }),
      );
      await tester.pumpAndSettle();
      expect(
        find.textContaining('Private rank 1 · Allocation only'),
        findsOneWidget,
      );
      expect(
        find.textContaining('Private rank 2 · Payment verified'),
        findsOneWidget,
      );
    },
  );

  testWidgets(
    'an active Fellow can inspect a private report and prefill a correction',
    (tester) async {
      var released = false;
      await tester.pumpWidget(
        _app(const FellowshipScreen(), (request) {
          if (request.path == '/fellowship/me/reports/$_id') {
            return {
              'id': _id,
              'title': 'Report',
              'released': released,
              'version': 1,
              'article': 'Material evidence',
              'method': 'The public record',
              'disclosures': 'None',
              'sources': [
                {'title': 'Statement', 'url': 'https://example.invalid'},
              ],
            };
          }
          return {
            ..._status,
            'membership': {'specialty': 'Arts', 'state': 'active'},
            'reports': [
              {
                'id': _id,
                'title': 'Report',
                'version': 1,
                'released': released,
              },
            ],
          };
        }),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('View submission'));
      await tester.pumpAndSettle();
      expect(find.text('Private submission'), findsOneWidget);
      expect(find.text('Material evidence'), findsOneWidget);
      released = true;
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.text('Refresh status'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Submit correction'));
      await tester.pumpAndSettle();
      expect(find.text('Describe the correction'), findsOneWidget);
      expect(find.text('Material evidence'), findsOneWidget);
    },
  );

  testWidgets(
    'anonymous readers see the citation, correction and reporting evidence',
    (tester) async {
      await tester.pumpWidget(
        _app(const FellowshipReportScreen(reportId: _id), (request) {
          expect(request.headers.containsKey('Authorization'), isFalse);
          return {
            'title': 'Record',
            'byline': 'Author',
            'specialty': 'Journalism',
            'publishedAt': '2026-11-01T01:00:00Z',
            'version': 2,
            'correction': 'Date fixed',
            'article': 'Documented work',
            'method': 'Public filings',
            'sources': [
              {'title': 'Record', 'url': 'https://example.invalid'},
            ],
            'disclosures': 'None',
          };
        }, guest: true),
      );
      await tester.pumpAndSettle();
      expect(find.text('Correction · Date fixed'), findsOneWidget);
      expect(find.text('Public filings'), findsOneWidget);
      expect(find.text('Cite this report'), findsOneWidget);
    },
  );

  testWidgets(
    'confirmed year recap uses actual currency units and gives no annual points',
    (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            annualRewardsProvider.overrideWith(
              (ref, year) async => {
                'year': year,
                'months': [
                  {'effectiveMonth': '$year-01', 'level': 5},
                ],
                'savings': [
                  {'currency': 'USD', 'savingMinor': 350},
                ],
              },
            ),
          ],
          child: const MaterialApp(home: MemberBenefitsScreen(annual: true)),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Level 5'), findsOneWidget);
      expect(find.textContaining('3.50'), findsOneWidget);
      expect(find.textContaining('no annual points'), findsOneWidget);
    },
  );

  testWidgets(
    'a member must separately link, reserve a code and await verification',
    (tester) async {
      final actions = <String>[];
      await tester.pumpWidget(
        _app(const MemberBenefitsScreen(), (request) {
          if (request.method == 'POST') {
            final body = request.data as _Json;
            actions.add(body['action'] as String);
            expect(
              request.headers['Idempotency-Key'],
              matches(RegExp('^[a-f0-9-]{36}')),
            );
            if (body['action'] == 'link') {
              expect(body['agree'], true);
              return {'state': 'linked'};
            }
            return {
              'state': 'issued',
              'token': 'temporary-claim-secret',
              'expiresAt': DateTime.now()
                  .toUtc()
                  .add(const Duration(minutes: 1))
                  .toIso8601String(),
            };
          }
          if (request.path.endsWith('partner-links')) {
            return {
              'claimsEnabled': true,
              'links': [
                if (actions.isNotEmpty)
                  {
                    'id': _id,
                    'partner': 'Fixture',
                    'active': true,
                    'variantId': _id,
                    'title': 'Test',
                  },
              ],
              'receipts': <_Json>[],
            };
          }
          return {
            'state': 'ready',
            'revision': 1,
            'level': 4,
            'offers': [
              {
                'id': _id,
                'status': 'selected',
                'title': 'Test',
                'partner': 'Fixture',
                'endsAt': '2027-01-01T00:00:00Z',
                'regions': 'Region',
                'level': 4,
                'termsVersion': 't1',
                'terms': 'Terms',
                'affiliateDisclosure': 'Independent',
                'consentDisclosure': 'You decide',
              },
            ],
          };
        }),
      );
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Link Fixture · Test'));
      await tester.tap(find.text('Link Fixture · Test'));
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'Link account'),
            )
            .onPressed,
        isNull,
      );
      await tester.enterText(find.byType(TextField), 'x' * 40);
      await tester.tap(find.byType(Checkbox));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Link account'));
      await tester.pumpAndSettle();
      expect(actions, ['link']);
      await tester.ensureVisible(find.text('Get single-use code'));
      await tester.tap(find.text('Get single-use code'));
      await tester.pumpAndSettle();
      expect(actions, ['link', 'claim']);
      expect(find.text('temporary-claim-secret'), findsOneWidget);
      expect(find.text('No verified partner redemptions yet.'), findsOneWidget);
      await tester.pump(const Duration(minutes: 2));
      expect(find.text('temporary-claim-secret'), findsNothing);
    },
  );

  testWidgets('selecting a partner requires terms and never creates a claim', (
    tester,
  ) async {
    final commands = <RequestOptions>[];
    await tester.pumpWidget(
      _app(const MemberBenefitsScreen(), (request) {
        if (request.method == 'POST') {
          commands.add(request);
          return {'state': 'selected'};
        }
        if (request.path.endsWith('partner-links')) {
          return {
            'claimsEnabled': false,
            'links': <_Json>[],
            'receipts': <_Json>[],
          };
        }
        return {
          'state': 'ready',
          'level': 3,
          'revision': 0,
          'offers': [
            {
              'id': _id,
              'partner': 'Test',
              'title': 'Fixture',
              'level': 3,
              'termsVersion': 't1',
              'terms': 'Offer terms',
              'discountBasisPoints': 2000,
              'endsAt': '2027-01-01T00:00:00Z',
              'regions': 'Region',
              'affiliateDisclosure': 'No commission',
              'consentDisclosure': 'Separate consent',
              'status': commands.isEmpty ? 'selectable' : 'selected',
            },
          ],
        };
      }),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Review and select'));
    await tester.pumpAndSettle();
    expect(commands, isEmpty);
    await tester.tap(find.text('Accept terms and select'));
    await tester.pumpAndSettle();
    expect(commands.single.path, '/rewards/me/benefits');
    expect(commands.single.data, {
      'acceptTerms': true,
      'variantId': _id,
      'expectedRevision': 0,
      'termsVersion': 't1',
    });
    expect(find.text('Selected'), findsOneWidget);
    expect(find.text('Get single-use code'), findsNothing);
  });

  testWidgets(
    'members can still withdraw consent when claim issuance is paused',
    (tester) async {
      RequestOptions? command;
      await tester.pumpWidget(
        _app(const MemberBenefitsScreen(), (request) {
          if (request.method == 'POST') {
            command = request;
            return {'state': 'revoked'};
          }
          if (request.path.endsWith('partner-links')) {
            return {
              'claimsEnabled': false,
              'links': [
                {
                  'id': _id,
                  'active': command == null,
                  'partner': 'Test',
                  'title': 'Fixture',
                },
              ],
              'receipts': <_Json>[],
            };
          }
          return {'state': 'pending', 'offers': <_Json>[]};
        }),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Withdraw consent'));
      await tester.pumpAndSettle();
      expect(command?.data, {'action': 'revoke', 'consentId': _id});
      expect(find.text('Withdraw consent'), findsNothing);
      expect(find.text('Consent withdrawn.'), findsOneWidget);
    },
  );
}
