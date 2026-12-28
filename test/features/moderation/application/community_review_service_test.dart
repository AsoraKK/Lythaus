import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/domain/auth_required_exception.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';
import 'package:lythaus/features/moderation/application/community_review.dart';

import '../../../helpers/feed_session.dart';

void main() {
  const authorCase = <String, dynamic>{
    'caseId': 'case',
    'decisionId': 'decision',
    'state': 'eligible',
    'recordedAt': '2026-10-20T12:00:00Z',
  };
  const queueItem = <String, dynamic>{
    'reviewClass': 'standard',
    'state': 'extended',
    'appealId': 'a/b',
    'question': 'Was the rule applied correctly?',
    'closesAt': '2026-10-24T00:00:00Z',
    'evidence': {'preview': 'Excerpt', 'ruleContext': 'Policy'},
  };
  late ProviderContainer container;
  late CommunityReviewService service;
  late FeedReadSession session;
  late List<RequestOptions> requests;
  late ReviewData response;
  void Function()? beforeReply;

  setUp(() {
    requests = [];
    response = {};
    beforeReply = null;
    final dio = Dio()
      ..interceptors.add(
        InterceptorsWrapper(
          onRequest: (request, handler) {
            requests.add(request);
            beforeReply?.call();
            handler.resolve(
              Response<ReviewData>(requestOptions: request, data: response),
            );
          },
        ),
      );
    container = ProviderContainer(
      overrides: [
        secureDioProvider.overrideWithValue(dio),
        authStateProvider.overrideWith(
          (ref) => FeedTestAuth(feedTestUser('reviewer')),
        ),
        jwtProvider.overrideWith((ref) async => 'session-token'),
      ],
    );
    addTearDown(dio.close);
    addTearDown(container.dispose);
    service = container.read(communityReviewServiceProvider);
    session = container.read(feedReadSessionProvider);
  });

  test('author and reviewer queues use distinct signed reads', () async {
    response = {
      'items': [authorCase],
    };
    expect(await service.list(session, review: false), [authorCase]);
    response = {
      'items': [queueItem],
    };
    expect(await service.list(session, review: true), [queueItem]);
    expect(requests.map((r) => r.path), [
      '/appeals/mine',
      '/appeals/review/queue',
    ]);
    for (final r in requests) {
      expect(r.method, 'GET');
      expect(r.headers['Authorization'], 'Bearer session-token');
      expect(r.headers, isNot(contains('Idempotency-Key')));
    }
  });

  test(
    'one ineligible or incomplete record rejects the entire queue',
    () async {
      for (final patch in [
        {'state': 'closed'},
        {'reviewClass': 'restricted'},
        {
          'evidence': {'preview': 'Missing rule'},
        },
        {'appealId': null},
        {'question': null},
        {'closesAt': null},
      ]) {
        response = {
          'items': [
            queueItem,
            {...queueItem, ...patch},
          ],
        };
        await expectLater(
          service.list(session, review: true),
          throwsFormatException,
        );
      }
      response = {
        'items': [
          {...authorCase, 'state': 'submitted'},
        ],
      };
      await expectLater(
        service.list(session, review: false),
        throwsFormatException,
      );
    },
  );

  test(
    'an appeal binds the decision and a withdrawal must confirm the same appeal',
    () async {
      response = {'appealId': 'a/b'};
      await service.appeal(session, authorCase, '  Review this evidence.  ');
      expect(requests.single.data, {
        'caseId': 'case',
        'expectedDecisionId': 'decision',
        'statement': 'Review this evidence.',
      });
      response = {'appealId': 'a/b', 'state': 'withdrawn'};
      await service.withdraw(session, 'a/b');
      expect(requests.last.path, '/appeals/a%2Fb/withdraw');
      response = {'appealId': 'different', 'state': 'withdrawn'};
      await expectLater(service.withdraw(session, 'a/b'), throwsStateError);
      response = {};
      await expectLater(
        service.appeal(session, authorCase, 'Evidence'),
        throwsStateError,
      );
    },
  );

  test(
    'votes bind the previous revision and use a fresh key per action',
    () async {
      response = {'choice': 'cannot_assess', 'revision': 1};
      await service.ballot(session, queueItem, ReviewChoice.cannotAssess);
      expect(requests.single.data, {
        'choice': 'cannot_assess',
        'reasonCode': 'insufficient_context',
        'expectedRevision': 0,
        'contextAcknowledged': true,
      });
      response = {'choice': 'recuse', 'revision': 2};
      await service.ballot(session, {
        ...queueItem,
        'ownBallot': {'revision': 1},
      }, ReviewChoice.recuse);
      expect(requests.last.data['expectedRevision'], 1);
      expect(requests.last.data['reasonCode'], 'conflict');
      expect(requests.last.path, '/appeals/a%2Fb/vote');
      expect(requests.every((r) => r.method == 'POST'), isTrue);
      final keys = requests.map((r) => r.headers['Idempotency-Key']).toSet();
      expect(keys, hasLength(2));
      expect(keys, everyElement(startsWith('community-appeal-')));
      await expectLater(
        service.ballot(session, queueItem, ReviewChoice.allow),
        throwsStateError,
      );
    },
  );

  test(
    'guests send no request and invalidated sessions drop in-flight evidence',
    () async {
      beforeReply = session.invalidate;
      response = {
        'items': [queueItem],
      };
      await expectLater(
        service.list(session, review: true),
        throwsA(isA<AuthRequiredException>()),
      );
      container.read(guestModeProvider.notifier).state = true;
      final guest = container.read(feedReadSessionProvider);
      await expectLater(service.list(guest, review: true), throwsStateError);
      expect(requests, hasLength(1));
    },
  );
}
