// ignore_for_file: public_member_api_docs
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/core/network/idempotency_key.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';

const communityReviewEnabled = bool.fromEnvironment(
  'COMMUNITY_APPEALS_ENABLED',
);

const memberAppealsEnabled =
    communityReviewEnabled || bool.fromEnvironment('TEXT_PUBLISHING');

enum ReviewChoice {
  retain('Rule applied correctly', 'rule_applies'),
  allow('Rule applied incorrectly', 'rule_misapplied'),
  cannotAssess('Insufficient context', 'insufficient_context'),
  recuse('I have a conflict', 'conflict');

  const ReviewChoice(this.label, this.reason);
  final String label;
  final String reason;
  String get code => this == cannotAssess ? 'cannot_assess' : name;
}

typedef ReviewData = Map<String, dynamic>;

final communityReviewServiceProvider = Provider(
  (ref) => CommunityReviewService(ref.watch(secureDioProvider)),
);

final communityReviewListProvider = FutureProvider.autoDispose
    .family<List<ReviewData>, bool>((ref, review) async {
      final session = ref.watch(feedReadSessionProvider);
      final service = ref.watch(communityReviewServiceProvider);
      final items = await service.list(session, review: review);
      session.requireCurrent();
      return items;
    });

class CommunityReviewService {
  const CommunityReviewService(this._dio);
  final Dio _dio;

  Future<ReviewData> _request(
    FeedReadSession session,
    String path, {
    ReviewData? body,
  }) async {
    final token = await session.readToken();
    if (token == null) throw StateError('Sign in required');
    final response = await _dio.request<ReviewData>(
      path,
      data: body,
      options: Options(
        method: body == null ? 'GET' : 'POST',
        headers: {
          'Authorization': 'Bearer $token',
          if (body != null)
            'Idempotency-Key': IdempotencyKey.create('community-appeal'),
        },
      ),
    );
    session.requireCurrent();
    return response.data ?? (throw const FormatException('No response'));
  }

  Future<List<ReviewData>> list(
    FeedReadSession session, {
    required bool review,
  }) async {
    final result = await _request(
      session,
      review ? '/appeals/review/queue' : '/appeals/mine',
    );
    final items = (result['items'] as List).cast<ReviewData>();
    for (final row in items) {
      if (review) {
        final evidence = row['evidence'];
        if (row['reviewClass'] != 'standard' ||
            !const {'open', 'extended'}.contains(row['state']) ||
            row['appealId'] is! String ||
            row['question'] is! String ||
            row['closesAt'] is! String ||
            evidence is! Map ||
            evidence['preview'] is! String ||
            evidence['ruleContext'] is! String) {
          throw const FormatException('Review was unavailable');
        }
      } else if (row['caseId'] is! String ||
          row['decisionId'] is! String ||
          row['recordedAt'] is! String ||
          row['state'] is! String ||
          (row['state'] != 'eligible' && row['appealId'] is! String)) {
        throw const FormatException('Case was unavailable');
      }
    }
    return items;
  }

  Future<void> appeal(
    FeedReadSession session,
    ReviewData item,
    String statement,
  ) async {
    final data = await _request(
      session,
      '/appeals',
      body: {
        'caseId': item['caseId'],
        'expectedDecisionId': item['decisionId'],
        'statement': statement.trim(),
      },
    );
    if (data['appealId'] is! String) throw StateError('Appeal unconfirmed');
  }

  Future<void> ballot(
    FeedReadSession session,
    ReviewData item,
    ReviewChoice choice,
  ) async {
    final id = Uri.encodeComponent(item['appealId'] as String);
    final result = await _request(
      session,
      '/appeals/$id/vote',
      body: {
        'choice': choice.code,
        'reasonCode': choice.reason,
        'expectedRevision': item['ownBallot']?['revision'] ?? 0,
        'contextAcknowledged': true,
      },
    );
    if (result['choice'] != choice.code || result['revision'] is! int) {
      throw StateError('Vote unconfirmed');
    }
  }

  Future<void> withdraw(FeedReadSession session, String id) async {
    final result = await _request(
      session,
      '/appeals/${Uri.encodeComponent(id)}/withdraw',
      body: const {},
    );
    if (result['appealId'] != id || result['state'] != 'withdrawn') {
      throw StateError('Withdrawal unconfirmed');
    }
  }
}
