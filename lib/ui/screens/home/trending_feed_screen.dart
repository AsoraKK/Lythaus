// ignore_for_file: public_member_api_docs

import 'package:flutter/material.dart';
import 'package:lythaus/features/feed/application/discovery_settings.dart';
import 'package:lythaus/ui/components/reading_pane.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lythaus/features/feed/domain/social_feed_repository.dart';

import 'package:lythaus/features/feed/application/social_feed_providers.dart';
import 'package:lythaus/design_system/components/lyth_empty_state.dart';
import 'package:lythaus/features/feed/presentation/post_detail_screen.dart';
import 'package:lythaus/state/models/post_feed_item_mapper.dart';
import 'package:lythaus/ui/components/feed_card.dart';
import 'package:lythaus/ui/theme/spacing.dart';

class TrendingFeedScreen extends ConsumerWidget {
  const TrendingFeedScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final trending = ref.watch(trendingFeedProvider);

    return ReadingPane(
      child: Scaffold(
        appBar: AppBar(
          title: const Text(
            developingStoriesEnabled ? 'Developing stories' : 'Trending',
          ),
        ),
        body: trending.when(
          data: (feed) => RefreshIndicator(
            onRefresh: () => ref.read(trendingFeedProvider.notifier).refresh(),
            child: feed.posts.isEmpty
                ? ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    children: const [
                      LythEmptyState(
                        icon: Icons.trending_up_outlined,
                        title: developingStoriesEnabled
                            ? 'No shared topics in the last two days'
                            : 'No trending posts yet',
                        subtitle: 'Pull down to refresh.',
                      ),
                    ],
                  )
                : ListView.separated(
                    padding: const EdgeInsets.only(
                      top: Spacing.sm,
                      bottom: Spacing.xl,
                    ),
                    itemBuilder: (context, index) {
                      if (developingStoriesEnabled && index == 0) {
                        return const Padding(
                          padding: EdgeInsets.all(16),
                          child: Text(
                            'The latest post on each topic covered by at least two authors in the last 48 hours. Shared topics don’t establish agreement or accuracy.',
                          ),
                        );
                      }
                      final item = mapPostToFeedItem(
                        feed.posts[developingStoriesEnabled
                            ? index - 1
                            : index],
                        feedId: 'trending',
                        fallbackTitle: 'Update',
                      );
                      return FeedCard(
                        item: item,
                        onTap: () => Navigator.of(context).push(
                          MaterialPageRoute<void>(
                            builder: (_) => PostDetailScreen(postId: item.id),
                          ),
                        ),
                      );
                    },
                    separatorBuilder: (_, __) =>
                        const SizedBox(height: Spacing.xs),
                    itemCount:
                        feed.posts.length + (developingStoriesEnabled ? 1 : 0),
                  ),
          ),
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (error, _) =>
              error is SocialFeedException &&
                  error.code == 'TRENDING_UNAVAILABLE'
              ? const LythEmptyState(
                  icon: Icons.trending_up_outlined,
                  title: 'Trending is not available yet.',
                  subtitle: 'You can still browse Discover.',
                )
              : Center(
                  child: Padding(
                    padding: const EdgeInsets.all(Spacing.lg),
                    child: LythEmptyState(
                      icon: Icons.cloud_off_outlined,
                      title: developingStoriesEnabled
                          ? 'Unable to load developing stories.'
                          : 'Unable to load trending right now.',
                      actionLabel: 'Retry',
                      onAction: () => ref.invalidate(trendingFeedProvider),
                    ),
                  ),
                ),
        ),
      ),
    );
  }
}
