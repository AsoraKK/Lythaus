// ignore_for_file: public_member_api_docs

library social_feed_service;

/// LYTHAUS SOCIAL FEED SERVICE
///
/// 🎯 Purpose: Implementation of social feed repository interface
/// 🏗️ Architecture: Application layer - implements domain contracts
/// 🔐 Dependency Rule: Depends on domain interfaces, implements concrete behavior
/// 📱 Platform: Flutter with Dio HTTP client

import 'package:dio/dio.dart';
import 'package:lythaus/features/auth/domain/auth_required_exception.dart';
import 'package:lythaus/features/feed/application/discovery_settings.dart'
    show discoverySyncEnabled, developingStoriesEnabled;
import 'package:lythaus/features/feed/domain/social_feed_repository.dart';
import 'package:lythaus/features/feed/domain/models.dart';
import 'package:lythaus/core/error/error_codes.dart';
import 'package:lythaus/core/network/idempotency_key.dart';
import 'package:lythaus/core/observability/lythaus_tracer.dart';

/// Concrete implementation of [SocialFeedRepository]
///
/// This service handles HTTP communication for social media feed operations:
/// - Converting API responses to domain models
/// - Handling pagination and caching
/// - Managing AI moderation data integration
/// - Throwing domain exceptions on failures
class SocialFeedService implements SocialFeedRepository {
  final Dio _dio;
  final String _baseUrl;

  SocialFeedService(this._dio, {String? baseUrl})
    : _baseUrl = baseUrl ?? _dio.options.baseUrl;

  Future<FeedResponse> _fetchCursorFeed({
    required String operation,
    required String urlPath,
    int limit = 25,
    String? cursor,
    String? token,
    Map<String, dynamic>? extraQuery,
    FeedRequestCancellation? cancellation,
  }) async {
    return LythausTracer.traceOperation(
      'SocialFeedService.$operation',
      () async {
        final dioCancellation = cancellation == null ? null : CancelToken();
        final removeCancellationListener = dioCancellation == null
            ? null
            : cancellation!.addListener(
                () => dioCancellation.cancel('feed_search_cancelled'),
              );
        final queryParameters = <String, dynamic>{
          'limit': limit,
          if (cursor != null) 'cursor': cursor,
          if (extraQuery != null) ...extraQuery,
        };
        try {
          final options = Options(
            headers: token != null ? {'Authorization': 'Bearer $token'} : null,
          );
          final response = dioCancellation == null
              ? await _dio.get<Map<String, dynamic>>(
                  urlPath,
                  queryParameters: queryParameters,
                  options: options,
                )
              : await _dio.get<Map<String, dynamic>>(
                  urlPath,
                  queryParameters: queryParameters,
                  cancelToken: dioCancellation,
                  options: options,
                );

          final data = response.data;
          if (data == null) {
            throw const SocialFeedException(
              'Invalid feed response',
              code: 'INVALID_RESPONSE',
            );
          }

          final payload = _unwrapEnvelope(data);
          final rawItems = payload['items'] ?? payload['posts'];
          final posts =
              (rawItems as List<dynamic>?)
                  ?.whereType<Map<Object?, Object?>>()
                  .map((item) => Post.fromJson(Map<String, dynamic>.from(item)))
                  .toList() ??
              [];

          return FeedResponse.fromCursor(
            posts: posts,
            nextCursor: _nextCursor(payload),
            limit: limit,
          );
        } finally {
          removeCancellationListener?.call();
        }
      },
      attributes: () {
        final attrs =
            LythausTracer.httpRequestAttributes(method: 'GET', url: urlPath)
              ..addAll({
                'request.limit': limit,
                'request.cursor_present': cursor != null,
                'request.has_token': token != null,
              });
        if (extraQuery != null && extraQuery.isNotEmpty) {
          attrs['request.extra_params'] = extraQuery.keys.join(',');
        }
        return attrs;
      }(),
      onError: (error) => _handleError(error),
    );
  }

  @override
  Future<FeedResponse> getDiscoverFeed({
    String? cursor,
    int limit = 25,
    String? token,
    String? tag,
    FeedRequestCancellation? cancellation,
  }) {
    return _fetchCursorFeed(
      operation: 'getDiscoverFeed',
      urlPath: '/feed/discover',
      cursor: cursor,
      limit: limit,
      token: token,
      extraQuery: tag == null
          ? null
          : discoverySyncEnabled && !tag.startsWith('#')
          ? {'q': tag}
          : {'tag': tag},
      cancellation: cancellation,
    );
  }

  @override
  Future<FeedResponse> getNewsFeed({
    String? cursor,
    int limit = 25,
    String? token,
  }) {
    return _fetchCursorFeed(
      operation: 'getNewsFeed',
      urlPath: '/feed/news',
      cursor: cursor,
      limit: limit,
      token: token,
    );
  }

  @override
  Future<FeedResponse> getUserFeed({
    required String userId,
    String? cursor,
    int limit = 25,
    String? token,
    bool includeReplies = false,
  }) {
    final extra = includeReplies ? {'includeReplies': 'true'} : null;
    return _fetchCursorFeed(
      operation: 'getUserFeed',
      urlPath: '/feed/user/$userId',
      cursor: cursor,
      limit: limit,
      token: token,
      extraQuery: extra,
    );
  }

  @override
  Future<FeedResponse> getFeed({
    required FeedParams params,
    String? token,
  }) async {
    return LythausTracer.traceOperation(
      'SocialFeedService.getFeed',
      () async {
        final response = await _dio.get<Map<String, dynamic>>(
          '$_baseUrl/feed',
          queryParameters: params.toJson(),
          options: Options(
            headers: token != null ? {'Authorization': 'Bearer $token'} : null,
          ),
        );

        final data = response.data;
        if (data == null) {
          throw const SocialFeedException(
            'Invalid feed response',
            code: 'INVALID_RESPONSE',
          );
        }

        if (data['success'] == true) {
          return FeedResponse.fromJson(_requireSuccessfulPayload(data));
        }

        final payload = _unwrapEnvelope(data);
        if (payload.containsKey('items') || payload.containsKey('posts')) {
          return FeedResponse.fromJson(payload);
        }

        final message = data['message'];
        throw SocialFeedException(
          message is String ? message : 'Failed to load feed',
          code: 'LOAD_FEED_FAILED',
        );
      },
      attributes:
          LythausTracer.httpRequestAttributes(method: 'GET', url: '/api/feed')
            ..addAll({
              'request.page': params.page,
              'request.page_size': params.pageSize,
              'request.feed_type': params.type.name,
              'request.has_token': token != null,
            }),
      onError: (error) => _handleError(error),
    );
  }

  @override
  Future<FeedResponse> getTrendingFeed({
    int page = 1,
    int pageSize = 20,
    String? token,
  }) async {
    if (developingStoriesEnabled && page == 1) {
      return _fetchCursorFeed(
        operation: 'getDevelopingStories',
        urlPath: '/feed/developing',
        limit: pageSize,
        token: token,
      );
    }
    throw const SocialFeedException(
      'Trending is not available yet.',
      code: 'TRENDING_UNAVAILABLE',
    );
  }

  @override
  Future<FeedResponse> getLocalFeed({
    required String location,
    double? radius,
    int page = 1,
    int pageSize = 20,
    String? token,
  }) async {
    return LythausTracer.traceOperation(
      'SocialFeedService.getLocalFeed',
      () async {
        final queryParams = <String, Object>{
          'location': location,
          'page': page,
          'pageSize': pageSize,
          if (radius != null) 'radius': radius,
        };

        final response = await _dio.get<Map<String, dynamic>>(
          '$_baseUrl/feed/local',
          queryParameters: queryParams,
          options: Options(
            headers: token != null ? {'Authorization': 'Bearer $token'} : null,
          ),
        );

        return _handleFeedResponse(response);
      },
      attributes:
          LythausTracer.httpRequestAttributes(
            method: 'GET',
            url: '/api/feed/local',
          )..addAll({
            'request.location': location,
            'request.radius': radius?.toString() ?? 'null',
            'request.page': page,
            'request.page_size': pageSize,
          }),
      onError: (error) => _handleError(error),
    );
  }

  @override
  Future<FeedResponse> getNewCreatorsFeed({
    int page = 1,
    int pageSize = 20,
    String? token,
  }) async {
    return LythausTracer.traceOperation(
      'SocialFeedService.getNewCreatorsFeed',
      () async {
        final response = await _dio.get<Map<String, dynamic>>(
          '$_baseUrl/feed/new-creators',
          queryParameters: {'page': page, 'pageSize': pageSize},
          options: Options(
            headers: token != null ? {'Authorization': 'Bearer $token'} : null,
          ),
        );

        return _handleFeedResponse(response);
      },
      attributes: LythausTracer.httpRequestAttributes(
        method: 'GET',
        url: '/api/feed/new-creators',
      )..addAll({'request.page': page, 'request.page_size': pageSize}),
      onError: (error) => _handleError(error),
    );
  }

  @override
  Future<FeedResponse> getFollowingFeed({
    int page = 1,
    int pageSize = 20,
    required String token,
  }) async {
    return LythausTracer.traceOperation(
      'SocialFeedService.getFollowingFeed',
      () async {
        final response = await _dio.get<Map<String, dynamic>>(
          '$_baseUrl/feed/following',
          queryParameters: {'page': page, 'pageSize': pageSize},
          options: Options(headers: {'Authorization': 'Bearer $token'}),
        );

        return _handleFeedResponse(response);
      },
      attributes: LythausTracer.httpRequestAttributes(
        method: 'GET',
        url: '/api/feed/following',
      )..addAll({'request.page': page, 'request.page_size': pageSize}),
      onError: (error) => _handleError(error),
    );
  }

  @override
  Future<Post> getPost({required String postId, String? token}) async {
    return LythausTracer.traceOperation(
      'SocialFeedService.getPost',
      () async {
        final response = await _dio.get<Map<String, dynamic>>(
          '$_baseUrl/posts/$postId',
          options: Options(
            headers: token != null ? {'Authorization': 'Bearer $token'} : null,
          ),
        );

        final data = response.data;
        if (data == null) {
          throw const SocialFeedException(
            'Invalid post response',
            code: 'INVALID_RESPONSE',
          );
        }

        if (data['success'] == true) {
          final payload = data['post'];
          if (payload is! Map<String, dynamic>) {
            throw const SocialFeedException(
              'Invalid post response',
              code: 'INVALID_RESPONSE',
            );
          }
          return Post.fromJson(payload);
        }

        final message = data['message'];
        throw SocialFeedException(
          message is String ? message : 'Post not found',
          code: 'POST_NOT_FOUND',
        );
      },
      attributes:
          LythausTracer.httpRequestAttributes(
            method: 'GET',
            url: '/api/posts/$postId',
          )..addAll({
            'request.post_id': postId,
            'request.has_token': token != null,
          }),
      onError: (error) => _handleError(error),
    );
  }

  @override
  Future<Post> likePost({
    required String postId,
    required bool isLike,
    required String token,
  }) async {
    return LythausTracer.traceOperation(
      'SocialFeedService.likePost',
      () async {
        if (isLike) {
          final response = await _dio.post<Map<String, dynamic>>(
            '$_baseUrl/posts/$postId/reactions',
            data: const {'reactionType': 'like'},
            options: _mutationOptions(token, 'reaction-create'),
          );
          _requireReactionResponse(response.data, postId);
        } else {
          final response = await _dio.delete<Map<String, dynamic>>(
            '$_baseUrl/posts/$postId/reactions',
            options: _mutationOptions(token, 'reaction-delete'),
          );
          _requireReactionDeleteResponse(response.data, postId);
        }
        return getPost(postId: postId, token: token);
      },
      attributes:
          LythausTracer.httpRequestAttributes(
            method: 'POST',
            url: '/api/posts/$postId/reactions',
          )..addAll({
            'request.post_id': postId,
            'request.action': isLike ? 'like' : 'unlike',
          }),
      onError: (error) => _handleError(error),
    );
  }

  @override
  Future<Post> dislikePost({
    required String postId,
    required bool isDislike,
    required String token,
  }) async {
    if (isDislike) {
      throw const SocialFeedException(
        'Dislikes are not a supported Lythaus reaction',
        code: 'UNSUPPORTED_REACTION',
      );
    }
    return likePost(postId: postId, isLike: false, token: token);
  }

  @override
  Future<List<Comment>> getComments({
    required String postId,
    int page = 1,
    int pageSize = 50,
    String? token,
  }) async {
    return LythausTracer.traceOperation(
      'SocialFeedService.getComments',
      () async {
        final response = await _dio.get<Map<String, dynamic>>(
          '$_baseUrl/posts/$postId/comments',
          queryParameters: {'page': page, 'pageSize': pageSize},
          options: Options(
            headers: token != null ? {'Authorization': 'Bearer $token'} : null,
          ),
        );

        final data = response.data;
        if (data == null) {
          throw const SocialFeedException(
            'Invalid comments response',
            code: 'INVALID_RESPONSE',
          );
        }

        if (data['success'] == true) {
          final commentsData = data['comments'];
          if (commentsData is! List) {
            throw const SocialFeedException(
              'Invalid comments response',
              code: 'INVALID_RESPONSE',
            );
          }
          return commentsData
              .whereType<Map<String, dynamic>>()
              .map(Comment.fromJson)
              .toList();
        }

        final message = data['message'];
        throw SocialFeedException(
          message is String ? message : 'Failed to load comments',
          code: 'LOAD_COMMENTS_FAILED',
        );
      },
      attributes:
          LythausTracer.httpRequestAttributes(
            method: 'GET',
            url: '/api/posts/$postId/comments',
          )..addAll({
            'request.post_id': postId,
            'request.page': page,
            'request.page_size': pageSize,
          }),
      onError: (error) => _handleError(error),
    );
  }

  @override
  Future<void> flagPost({
    required String postId,
    required String reason,
    String? details,
    required String token,
  }) async {
    return LythausTracer.traceOperation(
      'SocialFeedService.flagPost',
      () async {
        final response = await _dio.post<Map<String, dynamic>>(
          '$_baseUrl/flags',
          data: {
            'contentType': 'post',
            'contentId': postId,
            'reasonCode': reason,
          },
          options: _mutationOptions(token, 'flag-create'),
        );
        final flagId = response.data?['flagId'];
        if (flagId is! String || flagId.isEmpty) {
          throw const SocialFeedException(
            'Invalid flag response',
            code: 'INVALID_RESPONSE',
          );
        }
      },
      attributes:
          LythausTracer.httpRequestAttributes(method: 'POST', url: '/api/flags')
            ..addAll({
              'request.post_id': postId,
              'request.reason': reason,
              'request.has_details': details != null,
            }),
      onError: (error) => _handleError(error),
    );
  }

  /// Helper method to handle feed response parsing
  FeedResponse _handleFeedResponse(Response<Map<String, dynamic>> response) {
    final data = response.data;
    if (data == null) {
      throw const SocialFeedException(
        'Invalid feed response',
        code: 'INVALID_RESPONSE',
      );
    }

    if (data['success'] == true) {
      return FeedResponse.fromJson(_requireSuccessfulPayload(data));
    }

    final payload = _unwrapEnvelope(data);
    if (payload.containsKey('items') || payload.containsKey('posts')) {
      return FeedResponse.fromJson(payload);
    }

    final message = data['message'];
    throw SocialFeedException(
      message is String ? message : 'Failed to load feed',
      code: 'LOAD_FEED_FAILED',
    );
  }

  static Map<String, dynamic> _unwrapEnvelope(Map<String, dynamic> value) {
    final data = value['data'];
    return data is Map ? Map<String, dynamic>.from(data) : value;
  }

  Options _mutationOptions(String token, String scope) => Options(
    headers: {
      'Authorization': 'Bearer $token',
      'Idempotency-Key': IdempotencyKey.create(scope),
    },
  );

  void _requireReactionResponse(Map<String, dynamic>? data, String postId) {
    if (data?['postId'] != postId ||
        data?['reactionType'] is! String ||
        data?['changed'] is! bool) {
      throw const SocialFeedException(
        'Invalid reaction response',
        code: 'INVALID_RESPONSE',
      );
    }
  }

  void _requireReactionDeleteResponse(
    Map<String, dynamic>? data,
    String postId,
  ) {
    if (data?['postId'] != postId || data?['removed'] is! bool) {
      throw const SocialFeedException(
        'Invalid reaction response',
        code: 'INVALID_RESPONSE',
      );
    }
  }

  static Map<String, dynamic> _requireSuccessfulPayload(
    Map<String, dynamic> value,
  ) {
    final payload = value['data'];
    if (payload is! Map) {
      throw const SocialFeedException(
        'Invalid feed response',
        code: 'INVALID_RESPONSE',
      );
    }
    return Map<String, dynamic>.from(payload);
  }

  static String? _nextCursor(Map<String, dynamic> payload) {
    final direct =
        payload['nextCursor'] ??
        payload['continuationToken'] ??
        payload['cursor'];
    if (direct is String && direct.isNotEmpty) {
      return direct;
    }
    final pageInfo = payload['pageInfo'];
    if (pageInfo is Map) {
      final cursor = pageInfo['nextCursor'] ?? pageInfo['endCursor'];
      if (cursor is String && cursor.isNotEmpty) {
        return cursor;
      }
    }
    return null;
  }

  /// Helper method to handle and convert errors
  Never _handleError(dynamic error) {
    if (error is DioException) {
      final data = error.response?.data;
      String? code;
      if (data is Map<String, dynamic>) {
        if (data['code'] is String) {
          code = data['code'] as String;
        } else if (data['error'] is String) {
          code = data['error'] as String;
        } else if (data['error'] is Map<String, dynamic>) {
          final nested = data['error'] as Map<String, dynamic>;
          if (nested['code'] is String) {
            code = nested['code'] as String;
          }
        }
      }
      if (code == ErrorCodes.deviceIntegrityBlocked) {
        throw SocialFeedException(
          ErrorMessages.forCode(ErrorCodes.deviceIntegrityBlocked),
          code: ErrorCodes.deviceIntegrityBlocked,
          originalError: error,
        );
      }
      if (error.response?.statusCode == 401) {
        throw const AuthRequiredException();
      }
      if (error.response?.statusCode == 404) {
        throw SocialFeedException(
          'This feed is not available.',
          code: 'FEED_UNAVAILABLE',
          originalError: error,
        );
      }
      if (code == 'tag_search_unavailable') {
        throw SocialFeedException(
          'Tag search is temporarily unavailable.',
          code: code,
          originalError: error,
        );
      }
      if (code == 'rate_limit_exceeded') {
        throw SocialFeedException(
          'Please wait before searching again.',
          code: code,
          originalError: error,
        );
      }
      if (code == 'invalid_tag_search') {
        throw SocialFeedException(
          'Enter a valid tag.',
          code: code,
          originalError: error,
        );
      }
      throw SocialFeedException(
        'Network error: ${error.message}',
        code: 'NETWORK_ERROR',
        originalError: error,
      );
    }
    throw SocialFeedException(
      'Unexpected error: $error',
      code: 'UNKNOWN_ERROR',
      originalError: error,
    );
  }
}
