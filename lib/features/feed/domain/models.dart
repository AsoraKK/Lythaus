// ignore_for_file: public_member_api_docs

library feed_models;

import 'package:lythaus/features/profile/domain/public_author_label.dart';

/// LYTHAUS FEED DOMAIN MODELS
///
/// 🎯 Purpose: Core domain models for social media feed features
/// 🏗️ Architecture: Domain layer - defines business entities
/// 🔐 Dependency Rule: No dependencies on external layers
/// 📱 Platform: Dart domain models

class DiscoveryMetadata {
  const DiscoveryMetadata({
    this.topic,
    this.language,
    this.region,
    this.format,
    this.handle,
    this.receipt,
    this.reason,
  });
  final String? topic, language, region, format, handle, receipt, reason;
  factory DiscoveryMetadata.fromJson(Map<String, dynamic> json) =>
      DiscoveryMetadata(
        topic: json['topic'] as String?,
        language: json['languageCode'] as String?,
        region: json['regionCode'] as String?,
        format: json['format'] as String?,
        handle: json['authorHandle'] as String?,
        receipt: json['impressionReceipt'] as String?,
        reason: json['matchedInterest'] as String?,
      );
}

class Post {
  final DiscoveryMetadata? discovery;
  final String id;
  final String authorId;
  final String authorUsername;
  final String text;
  final String? title;
  final String? viewerReaction;
  final bool isPublication;
  final String? backingPostId;
  final DateTime createdAt;
  final DateTime? publishedAt;
  final DateTime? updatedAt;
  final int likeCount;
  final int dislikeCount;
  final int commentCount;
  final List<String>? mediaUrls;
  final PostModerationData? moderation;
  final PostMetadata? metadata;
  final NewsSource? source;
  final bool isNews;
  final bool userLiked;
  final bool userDisliked;
  final String trustStatus;
  final PostTrustTimeline timeline;
  final bool hasAppeal;
  final bool proofSignalsProvided;
  final bool verifiedContextBadgeEligible;
  final bool featuredEligible;
  final PostAuthorship authorship;
  final String? moderationState;
  final String? declaredCreationMode;

  const Post({
    required this.id,
    required this.authorId,
    required this.authorUsername,
    required this.text,
    this.title,
    this.discovery,
    this.viewerReaction,
    this.isPublication = false,
    this.backingPostId,
    required this.createdAt,
    this.publishedAt,
    this.updatedAt,
    this.likeCount = 0,
    this.dislikeCount = 0,
    this.commentCount = 0,
    this.mediaUrls,
    this.moderation,
    this.metadata,
    this.source,
    this.isNews = false,
    this.userLiked = false,
    this.userDisliked = false,
    this.trustStatus = 'no_extra_signals',
    this.timeline = const PostTrustTimeline(),
    this.hasAppeal = false,
    this.proofSignalsProvided = false,
    this.verifiedContextBadgeEligible = false,
    this.featuredEligible = false,
    this.authorship = const PostAuthorship.underReview(),
    this.moderationState,
    this.declaredCreationMode,
  });

  factory Post.fromJson(Map<String, dynamic> json) {
    final author = json['author'] as Map<String, dynamic>?;
    final textValue = _extractText(json);
    final metadata = _extractMetadata(json);
    final media = json['mediaUrls'];
    final moderation = json['moderation'];
    final sourceJson = json['source'];
    final authorId =
        json['authorId']?.toString() ?? author?['id']?.toString() ?? '';
    final username = publicAuthorLabel(
      json['authorDisplayName'] as String? ??
          author?['displayName'] as String? ??
          json['authorUsername'] as String? ??
          author?['username'] as String?,
      handle: json['authorHandle'] as String? ?? author?['handle'] as String?,
      authorId: authorId,
    );
    final createdAtValue = json['createdAt'] ?? json['publishedAt'];

    String normalizeTrustStatus(Object? value) {
      const allowed = {
        'verified_signals_attached',
        'no_extra_signals',
        'under_appeal',
        'actioned',
      };
      if (value is String && allowed.contains(value)) {
        return value;
      }
      return 'no_extra_signals';
    }

    return Post(
      id: json['id']?.toString() ?? '',
      authorId: authorId,
      authorUsername: username,
      text: textValue,
      discovery: DiscoveryMetadata.fromJson(json),
      title: json['title'] is String ? (json['title'] as String).trim() : null,
      viewerReaction:
          const [
            'like',
            'insightful',
            'support',
          ].contains(json['viewerReaction'])
          ? json['viewerReaction'] as String
          : null,
      isPublication: json.containsKey('post_id'),
      backingPostId: json['post_id'] as String?,
      createdAt:
          DateTime.tryParse(createdAtValue?.toString() ?? '') ??
          DateTime.fromMillisecondsSinceEpoch(0, isUtc: true),
      publishedAt: DateTime.tryParse(json['publishedAt']?.toString() ?? ''),
      updatedAt: json['updatedAt'] != null
          ? DateTime.parse(json['updatedAt'] as String)
          : null,
      likeCount: json['likeCount'] as int? ?? 0,
      dislikeCount: json['dislikeCount'] as int? ?? 0,
      commentCount: json['commentCount'] as int? ?? 0,
      mediaUrls: media is List ? media.whereType<String>().toList() : null,
      moderation: moderation is Map
          ? PostModerationData.fromJson(Map<String, dynamic>.from(moderation))
          : null,
      metadata: metadata,
      source: sourceJson is Map<String, dynamic>
          ? NewsSource.fromJson(sourceJson)
          : sourceJson is Map
          ? NewsSource.fromJson(Map<String, dynamic>.from(sourceJson))
          : null,
      isNews:
          (json['isNews'] as bool?) ??
          (metadata?.category == 'news' || json['topic'] == 'news'),
      userLiked:
          json['userLiked'] as bool? ??
          json['viewerHasLiked'] as bool? ??
          false,
      userDisliked:
          json['userDisliked'] as bool? ??
          json['viewerHasDisliked'] as bool? ??
          false,
      trustStatus: normalizeTrustStatus(json['trustStatus']),
      timeline: PostTrustTimeline.fromJson(
        json['timeline'] is Map<String, dynamic>
            ? json['timeline'] as Map<String, dynamic>
            : json['timeline'] is Map
            ? Map<String, dynamic>.from(json['timeline'] as Map)
            : null,
      ),
      hasAppeal: json['hasAppeal'] as bool? ?? false,
      proofSignalsProvided: json['proofSignalsProvided'] as bool? ?? false,
      verifiedContextBadgeEligible:
          json['verifiedContextBadgeEligible'] as bool? ?? false,
      featuredEligible: json['featuredEligible'] as bool? ?? false,
      moderationState:
          json['moderationState'] as String? ??
          (json['authorship'] is Map &&
                  (json['authorship'] as Map)['reviewState'] == 'pending'
              ? 'under_review'
              : null),
      declaredCreationMode:
          json['declaredCreationMode'] as String? ??
          (json['authorship'] is Map
              ? switch ((json['authorship'] as Map)['declaredAuthorship']) {
                  'human' => 'human',
                  'assisted' => 'ai_assisted',
                  _ => null,
                }
              : null),
      authorship: PostAuthorship.fromJson(
        json['authorship'] is Map<String, dynamic>
            ? json['authorship'] as Map<String, dynamic>
            : json['authorship'] is Map
            ? Map<String, dynamic>.from(json['authorship'] as Map)
            : null,
        legacyValue:
            json['publicLabel']?.toString() ?? json['aiLabel']?.toString(),
      ),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'authorId': authorId,
      'authorUsername': authorUsername,
      if (title != null) 'title': title,
      if (viewerReaction != null) 'viewerReaction': viewerReaction,
      if (isPublication) 'post_id': backingPostId,
      'text': text,
      'createdAt': createdAt.toIso8601String(),
      if (publishedAt != null) 'publishedAt': publishedAt!.toIso8601String(),
      if (updatedAt != null) 'updatedAt': updatedAt!.toIso8601String(),
      'likeCount': likeCount,
      'dislikeCount': dislikeCount,
      'commentCount': commentCount,
      if (mediaUrls != null) 'mediaUrls': mediaUrls,
      if (moderation != null) 'moderation': moderation!.toJson(),
      if (metadata != null) 'metadata': metadata!.toJson(),
      if (source != null) 'source': source!.toJson(),
      'isNews': isNews,
      'userLiked': userLiked,
      'userDisliked': userDisliked,
      'trustStatus': trustStatus,
      'timeline': timeline.toJson(),
      'hasAppeal': hasAppeal,
      'proofSignalsProvided': proofSignalsProvided,
      'verifiedContextBadgeEligible': verifiedContextBadgeEligible,
      'featuredEligible': featuredEligible,
      'authorship': authorship.toJson(),
      if (moderationState != null) 'moderationState': moderationState,
      if (declaredCreationMode != null)
        'declaredCreationMode': declaredCreationMode,
    };
  }

  static String _extractText(Map<String, dynamic> json) {
    return (json['body'] ?? json['text'] ?? json['content'] ?? '') as String;
  }

  static PostMetadata? _extractMetadata(Map<String, dynamic> json) {
    final metadataJson = json['metadata'] as Map<String, dynamic>?;
    if (metadataJson != null) {
      return PostMetadata.fromJson(metadataJson);
    }
    final topics = json['topics'];
    final tags = topics is List ? List<String>.from(topics) : null;
    final location = json['location'] as String?;
    final category = json['category'] as String?;
    if (location != null ||
        (tags != null && tags.isNotEmpty) ||
        category != null) {
      return PostMetadata(location: location, tags: tags, category: category);
    }
    return null;
  }
}

class PostTrustTimeline {
  final String created;
  final String mediaChecked;
  final String moderation;
  final String? appeal;

  const PostTrustTimeline({
    this.created = 'complete',
    this.mediaChecked = 'none',
    this.moderation = 'none',
    this.appeal,
  });

  factory PostTrustTimeline.fromJson(Map<String, dynamic>? json) {
    String normalizeCreated(Object? _) => 'complete';

    String normalizeMediaChecked(Object? value) {
      if (value == 'complete' || value == 'none') {
        return value as String;
      }
      return 'none';
    }

    String normalizeModeration(Object? value) {
      if (value == 'complete' ||
          value == 'warn' ||
          value == 'actioned' ||
          value == 'none') {
        return value as String;
      }
      return 'none';
    }

    String? normalizeAppeal(Object? value) {
      if (value == 'open' || value == 'resolved') {
        return value as String;
      }
      return null;
    }

    if (json == null) {
      return const PostTrustTimeline();
    }

    return PostTrustTimeline(
      created: normalizeCreated(json['created']),
      mediaChecked: normalizeMediaChecked(json['mediaChecked']),
      moderation: normalizeModeration(json['moderation']),
      appeal: normalizeAppeal(json['appeal']),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'created': created,
      'mediaChecked': mediaChecked,
      'moderation': moderation,
      if (appeal != null) 'appeal': appeal,
    };
  }
}

class NewsSource {
  final String type;
  final String name;
  final String? url;
  final String? feedUrl;
  final String? externalId;
  final DateTime? publishedAt;
  final DateTime? ingestedAt;
  final String? ingestedBy;
  final String? ingestMethod;

  const NewsSource({
    required this.type,
    required this.name,
    this.url,
    this.feedUrl,
    this.externalId,
    this.publishedAt,
    this.ingestedAt,
    this.ingestedBy,
    this.ingestMethod,
  });

  factory NewsSource.fromJson(Map<String, dynamic> json) {
    DateTime? parseDate(Object? value) {
      if (value is! String || value.isEmpty) {
        return null;
      }
      try {
        return DateTime.parse(value);
      } catch (_) {
        return null;
      }
    }

    return NewsSource(
      type: json['type'] as String? ?? 'curated',
      name: json['name'] as String? ?? 'Unknown source',
      url: json['url'] as String?,
      feedUrl: json['feedUrl'] as String?,
      externalId: json['externalId'] as String?,
      publishedAt: parseDate(json['publishedAt']),
      ingestedAt: parseDate(json['ingestedAt']),
      ingestedBy: json['ingestedBy'] as String?,
      ingestMethod: json['ingestMethod'] as String?,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'type': type,
      'name': name,
      if (url != null) 'url': url,
      if (feedUrl != null) 'feedUrl': feedUrl,
      if (externalId != null) 'externalId': externalId,
      if (publishedAt != null) 'publishedAt': publishedAt!.toIso8601String(),
      if (ingestedAt != null) 'ingestedAt': ingestedAt!.toIso8601String(),
      if (ingestedBy != null) 'ingestedBy': ingestedBy,
      if (ingestMethod != null) 'ingestMethod': ingestMethod,
    };
  }
}

/// AI moderation data attached to posts
class PostModerationData {
  final String confidence; // 'high', 'medium', 'low', 'ai_generated'
  final double score; // 0.0 - 1.0 confidence score
  final List<String> flags; // Content flags from AI analysis
  final DateTime analyzedAt;
  final String provider; // 'lythaus_authenticity_ai', 'openai_moderation', etc.

  const PostModerationData({
    required this.confidence,
    required this.score,
    required this.flags,
    required this.analyzedAt,
    required this.provider,
  });

  factory PostModerationData.fromJson(Map<String, dynamic> json) {
    final flags = json['flags'];
    return PostModerationData(
      confidence: json['confidence'] as String,
      score: (json['score'] as num).toDouble(),
      flags: flags is List ? List<String>.from(flags) : const <String>[],
      analyzedAt: DateTime.parse(json['analyzedAt'] as String),
      provider: json['provider'] as String,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'confidence': confidence,
      'score': score,
      'flags': flags,
      'analyzedAt': analyzedAt.toIso8601String(),
      'provider': provider,
    };
  }
}

/// Additional metadata for posts
class PostMetadata {
  final String? location;
  final List<String>? tags;
  final bool isPinned;
  final bool isEdited;
  final String? category;

  const PostMetadata({
    this.location,
    this.tags,
    this.isPinned = false,
    this.isEdited = false,
    this.category,
  });

  factory PostMetadata.fromJson(Map<String, dynamic> json) {
    final tags = json['tags'];
    return PostMetadata(
      location: json['location'] as String?,
      tags: tags is List ? List<String>.from(tags) : null,
      isPinned: json['isPinned'] as bool? ?? false,
      isEdited: json['isEdited'] as bool? ?? false,
      category: json['category'] as String?,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      if (location != null) 'location': location,
      if (tags != null) 'tags': tags,
      'isPinned': isPinned,
      'isEdited': isEdited,
      if (category != null) 'category': category,
    };
  }
}

class Comment {
  final String id;
  final String postId;
  final String authorId;
  final String authorUsername;
  final String text;
  final DateTime createdAt;
  final int likeCount;
  final int dislikeCount;
  final String? parentCommentId; // For threaded replies
  final String? declaredCreationMode;
  final String? moderationState;
  final bool deleted;

  const Comment({
    required this.id,
    required this.postId,
    required this.authorId,
    required this.authorUsername,
    required this.text,
    required this.createdAt,
    this.likeCount = 0,
    this.dislikeCount = 0,
    this.parentCommentId,
    this.declaredCreationMode,
    this.moderationState,
    this.deleted = false,
  });

  factory Comment.fromJson(Map<String, dynamic> json) {
    return Comment(
      id: (json['id'] ?? json['commentId']) as String,
      postId: json['postId'] as String? ?? '',
      authorId: json['authorId'] as String? ?? '',
      authorUsername: publicAuthorLabel(
        json['authorDisplayName'] as String? ??
            json['authorUsername'] as String?,
        handle: json['authorHandle'] as String?,
        authorId: json['authorId'] as String?,
      ),
      text: json['deleted'] == true
          ? '[deleted]'
          : (json['body'] ?? json['text']) as String? ?? '',
      createdAt:
          DateTime.tryParse(json['createdAt'] as String? ?? '') ??
          DateTime.fromMillisecondsSinceEpoch(0, isUtc: true),
      likeCount: json['likeCount'] as int? ?? 0,
      dislikeCount: json['dislikeCount'] as int? ?? 0,
      parentCommentId: (json['parentId'] ?? json['parentCommentId']) as String?,
      declaredCreationMode: json['declaredCreationMode'] as String?,
      moderationState: json['moderationState'] as String?,
      deleted: json['deleted'] == true,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'postId': postId,
      'authorId': authorId,
      'authorUsername': authorUsername,
      'text': text,
      'createdAt': createdAt.toIso8601String(),
      'likeCount': likeCount,
      'dislikeCount': dislikeCount,
      if (parentCommentId != null) 'parentCommentId': parentCommentId,
      if (declaredCreationMode != null)
        'declaredCreationMode': declaredCreationMode,
      if (moderationState != null) 'moderationState': moderationState,
      'deleted': deleted,
    };
  }
}

/// Feed response with pagination support
class FeedResponse {
  final List<Post> posts;
  final int totalCount;
  final bool hasMore;
  final String? nextCursor;
  final int page;
  final int pageSize;

  const FeedResponse({
    required this.posts,
    required this.totalCount,
    required this.hasMore,
    this.nextCursor,
    required this.page,
    required this.pageSize,
  });

  factory FeedResponse.fromCursor({
    required List<Post> posts,
    String? nextCursor,
    int limit = 20,
  }) {
    return FeedResponse(
      posts: posts,
      totalCount: posts.length,
      hasMore: nextCursor != null && nextCursor.isNotEmpty,
      nextCursor: nextCursor,
      page: 1,
      pageSize: limit,
    );
  }

  factory FeedResponse.fromJson(Map<String, dynamic> json) {
    final wrappedData = json['data'];
    final payload = wrappedData is Map<Object?, Object?>
        ? Map<String, dynamic>.from(wrappedData)
        : json;
    final posts = payload['items'] ?? payload['posts'];
    final nextCursor = _nextCursor(payload);
    return FeedResponse(
      posts: posts is List
          ? posts
                .whereType<Map<Object?, Object?>>()
                .map((post) => Post.fromJson(Map<String, dynamic>.from(post)))
                .toList()
          : const <Post>[],
      totalCount:
          payload['totalCount'] as int? ?? (posts is List ? posts.length : 0),
      hasMore:
          payload['hasMore'] as bool? ??
          (nextCursor != null && nextCursor.isNotEmpty),
      nextCursor: nextCursor,
      page: payload['page'] as int? ?? 1,
      pageSize: payload['pageSize'] as int? ?? 20,
    );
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
}

/// Feed parameters for API requests
class FeedParams {
  final int page;
  final int pageSize;
  final String? cursor;
  final FeedType type;
  final String? location;
  final List<String>? tags;
  final String? category;

  const FeedParams({
    this.page = 1,
    this.pageSize = 20,
    this.cursor,
    this.type = FeedType.notable,
    this.location,
    this.tags,
    this.category,
  });

  Map<String, dynamic> toJson() {
    return {
      'page': page,
      'pageSize': pageSize,
      if (cursor != null) 'cursor': cursor,
      'type': type.name,
      if (location != null) 'location': location,
      if (tags != null) 'tags': tags,
      if (category != null) 'category': category,
    };
  }
}

/// Types of feeds available
enum FeedType { notable, newest, local, following, newCreators }

/// Content authorship labels for AI transparency display.
/// Labels match the Lythaus public transparency taxonomy:
/// Human-authored, AI-assisted, and Under review.
enum ContentAuthorship {
  humanAuthored,
  aiAssisted,
  underReview;

  String get label => switch (this) {
    ContentAuthorship.humanAuthored => 'Human-authored',
    ContentAuthorship.aiAssisted => 'AI-assisted',
    ContentAuthorship.underReview => 'Under review',
  };

  /// Map raw API/moderation values to an authorship label.
  /// Handles both legacy confidence levels (high/medium/low) and
  /// canonical authorship strings (human_authored/ai_assisted/ai_generated/under_review).
  static ContentAuthorship fromString(String? confidence) {
    return switch (confidence?.toLowerCase()) {
      'human-authored' ||
      'human_authored' ||
      'human' ||
      'high' => ContentAuthorship.humanAuthored,
      'ai-assisted' ||
      'ai_assisted' ||
      'assisted' ||
      'medium' ||
      'low' => ContentAuthorship.aiAssisted,
      'ai-generated' ||
      'ai_generated' ||
      'ai_gen' ||
      'generated' => ContentAuthorship.underReview,
      'under review' || 'under_review' => ContentAuthorship.underReview,
      _ => ContentAuthorship.underReview,
    };
  }
}

extension ContentAuthorshipExtension on ContentAuthorship {
  String get displayLabel => switch (this) {
    ContentAuthorship.humanAuthored => 'Human-authored',
    ContentAuthorship.aiAssisted => 'AI-assisted',
    ContentAuthorship.underReview => 'Under review',
  };
}

class PostAuthorship {
  final ContentAuthorship label;
  final String classificationSource;
  final String classificationState;
  final String reviewState;
  final String appealState;
  final String labelVersion;

  const PostAuthorship({
    required this.label,
    required this.classificationSource,
    required this.classificationState,
    required this.reviewState,
    required this.appealState,
    required this.labelVersion,
  });

  const PostAuthorship.underReview()
    : label = ContentAuthorship.underReview,
      classificationSource = 'automated_classification',
      classificationState = 'unavailable',
      reviewState = 'pending',
      appealState = 'eligible',
      labelVersion = 'legacy-unclassified';

  factory PostAuthorship.fromJson(
    Map<String, dynamic>? json, {
    String? legacyValue,
  }) {
    if (json == null) {
      final legacyLabel = ContentAuthorship.fromString(legacyValue);
      return PostAuthorship(
        label: legacyLabel,
        classificationSource: 'user_disclosure',
        classificationState: legacyValue == null ? 'unavailable' : 'confirmed',
        reviewState: legacyValue == null ? 'pending' : 'not_required',
        appealState: legacyValue == null ? 'eligible' : 'none',
        labelVersion: 'legacy-migrated-v1',
      );
    }
    return PostAuthorship(
      label: ContentAuthorship.fromString(json['authorshipLabel']?.toString()),
      classificationSource:
          json['classificationSource']?.toString() ??
          'automated_classification',
      classificationState:
          json['classificationState']?.toString() ?? 'unavailable',
      reviewState: json['reviewState']?.toString() ?? 'pending',
      appealState: json['appealState']?.toString() ?? 'eligible',
      labelVersion: json['labelVersion']?.toString() ?? 'unknown',
    );
  }

  Map<String, dynamic> toJson() => {
    'authorshipLabel': label.label,
    'classificationSource': classificationSource,
    'classificationState': classificationState,
    'reviewState': reviewState,
    'appealState': appealState,
    'labelVersion': labelVersion,
  };
}
