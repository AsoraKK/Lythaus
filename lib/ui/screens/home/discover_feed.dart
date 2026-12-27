// ignore_for_file: public_member_api_docs

import 'package:flutter/material.dart';
import 'package:lythaus/features/feed/application/discovery_settings.dart';
import 'package:lythaus/features/feed/presentation/discovery_settings_screen.dart';
import 'package:lythaus/features/feed/presentation/discovery_visibility.dart';
import 'package:lythaus/design_system/theme/theme_build_context_x.dart';
import 'package:lythaus/state/models/feed_models.dart';
import 'package:lythaus/ui/components/interactive_feed_card.dart';

class DiscoverFeed extends StatelessWidget {
  const DiscoverFeed({
    super.key,
    required this.feed,
    this.settings,
    required this.items,
    this.controller,
    this.hasMore = false,
    this.isLoadingMore = false,
    this.isRefreshing = false,
    this.hasError = false,
    this.showNewPostsPill = false,
    this.onNewPostsPillTap,
    this.onLoadMore,
    this.onRefresh,
    this.currentUserId,
    this.onEditItem,
    this.onOpenItem,
    this.showContext = true,
  });

  final FeedModel feed;
  final DiscoverySettings? settings;
  final List<FeedItem> items;
  final ScrollController? controller;
  final bool hasMore;
  final bool isLoadingMore;
  final bool isRefreshing;
  final bool hasError;
  final bool showNewPostsPill;
  final VoidCallback? onNewPostsPillTap;
  final VoidCallback? onLoadMore;
  final Future<void> Function()? onRefresh;
  final String? currentUserId;
  final Future<void> Function(FeedItem item)? onEditItem;
  final Future<void> Function(FeedItem item)? onOpenItem;
  final bool showContext;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final following = feed.id == 'following';
    final filtered = settings?.filtered ?? false;
    return Align(
      alignment: Alignment.topCenter,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 992),
        child: RefreshIndicator(
          onRefresh: onRefresh ?? () async {},
          child: NotificationListener<ScrollNotification>(
            onNotification: (notification) {
              if (onLoadMore == null ||
                  !hasMore ||
                  isLoadingMore ||
                  isRefreshing ||
                  hasError) {
                return false;
              }
              if (notification.metrics.pixels >=
                  notification.metrics.maxScrollExtent - 200) {
                onLoadMore!.call();
              }
              return false;
            },
            child: CustomScrollView(
              controller: controller,
              physics: const AlwaysScrollableScrollPhysics(),
              slivers: [
                if (showContext)
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.center,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  following
                                      ? 'People you follow, newest first.'
                                      : settings == null ||
                                            settings!.mode ==
                                                DiscoveryMode.newest
                                      ? 'Public posts, newest first.'
                                      : settings!.mode == DiscoveryMode.strict
                                      ? 'Your selected interests.'
                                      : settings!.interests.isEmpty
                                      ? (discoverySyncEnabled &&
                                                currentUserId != null
                                            ? 'Explore public posts.'
                                            : 'Public posts, newest first.')
                                      : 'Selected for your interests.',
                                  style: theme.textTheme.bodySmall,
                                ),
                              ],
                            ),
                          ),
                          if (!following && settings != null)
                            IconButton(
                              tooltip: 'Personalise Discovery',
                              onPressed: () => openDiscoverySettings(context),
                              icon: const Icon(Icons.tune_rounded),
                            ),
                          if (onRefresh != null &&
                              !hasError &&
                              items.isNotEmpty)
                            IconButton(
                              tooltip: 'Refresh feed',
                              onPressed: isRefreshing ? null : onRefresh,
                              icon: const Icon(Icons.refresh),
                            ),
                        ],
                      ),
                    ),
                  ),
                if (isRefreshing)
                  const SliverToBoxAdapter(
                    child: _FeedProgress(label: 'Loading posts'),
                  ),
                if (hasError && !isRefreshing)
                  SliverToBoxAdapter(
                    child: _FeedNotice(
                      icon: Icons.wifi_off_outlined,
                      title: items.isEmpty
                          ? 'Couldn’t load posts'
                          : 'Couldn’t update the feed',
                      message: items.isEmpty
                          ? 'Check your connection and try again.'
                          : 'You can keep reading loaded posts, or try again.',
                      action: onRefresh == null ? null : () => onRefresh!(),
                      actionLabel: 'Retry',
                    ),
                  ),
                if (items.isEmpty && !isRefreshing && !hasError)
                  SliverToBoxAdapter(
                    child: _FeedNotice(
                      icon: Icons.forum_outlined,
                      title: following
                          ? 'No posts from people you follow'
                          : filtered
                          ? 'No matching posts'
                          : 'No public posts yet',
                      message: following
                          ? 'Follow an author to see their latest work here.'
                          : filtered
                          ? 'Change your interests or explore older posts.'
                          : currentUserId == null
                          ? 'Discover shows public posts. Check again later for new posts.'
                          : 'Only public posts appear in Discover. Your private and pending posts are in Profile.',
                      action: hasMore
                          ? onLoadMore
                          : filtered
                          ? () => openDiscoverySettings(context)
                          : onRefresh == null
                          ? null
                          : () => onRefresh!(),
                      actionLabel: hasMore
                          ? 'Explore older posts'
                          : filtered
                          ? 'Edit interests'
                          : 'Check for posts',
                    ),
                  ),
                if (showNewPostsPill && items.isNotEmpty)
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 24),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: TextButton.icon(
                          icon: const Icon(Icons.arrow_upward, size: 18),
                          label: const Text('New posts'),
                          onPressed: onNewPostsPillTap,
                        ),
                      ),
                    ),
                  ),
                SliverList.builder(
                  itemBuilder: (context, index) {
                    final item = items[index];
                    final canEdit =
                        currentUserId != null && currentUserId == item.authorId;
                    final match =
                        item.discovery?.reason ?? settings?.match(item);
                    final card = InteractiveFeedCard(
                      item: item,
                      feedExplanation: following
                          ? 'You follow this author. Following shows newest posts first.'
                          : settings?.mode == DiscoveryMode.newest
                          ? 'Newest first keeps your filters and sorts by date.'
                          : match != null
                          ? 'This post matches your interest in “$match”. '
                                'You can change your interests in Discovery.'
                          : settings?.mode == DiscoveryMode.balanced
                          ? 'Balanced Discovery includes work outside your '
                                'interests. Choose Selected interests only to '
                                'narrow your feed.'
                          : null,
                      onTap: onOpenItem == null
                          ? null
                          : () => onOpenItem!(item),
                      canEdit: canEdit,
                      onEdit: canEdit && onEditItem != null
                          ? () => onEditItem!(item)
                          : null,
                    );
                    final receipt = item.discovery?.receipt;
                    final post = receipt == null
                        ? card
                        : DiscoveryVisibility(
                            key: ValueKey(receipt),
                            receipt: receipt,
                            child: card,
                          );
                    if (match == null || following) return post;
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          child: TextButton.icon(
                            onPressed: () => openDiscoverySettings(context),
                            icon: const Icon(Icons.tune, size: 16),
                            label: Text('$match · Edit interests'),
                          ),
                        ),
                        post,
                      ],
                    );
                  },
                  itemCount: items.length,
                ),
                if (items.isNotEmpty)
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: isLoadingMore
                          ? const _FeedProgress(label: 'Loading more posts')
                          : Center(
                              child: hasMore
                                  ? TextButton(
                                      onPressed: isRefreshing || hasError
                                          ? null
                                          : onLoadMore,
                                      child: const Text('Load more posts'),
                                    )
                                  : filtered
                                  ? TextButton(
                                      onPressed: () =>
                                          openDiscoverySettings(context),
                                      child: const Text(
                                        'Broaden your interests',
                                      ),
                                    )
                                  : const SizedBox.shrink(),
                            ),
                    ),
                  ),
                const SliverPadding(padding: EdgeInsets.only(bottom: 24)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _FeedProgress extends StatelessWidget {
  const _FeedProgress({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        children: [
          const SizedBox(
            width: 24,
            height: 24,
            child: CircularProgressIndicator(strokeWidth: 2),
          ),
          const SizedBox(height: 12),
          Text(label, style: context.textTheme.bodyMedium),
        ],
      ),
    ),
  );
}

class _FeedNotice extends StatelessWidget {
  const _FeedNotice({
    required this.icon,
    required this.title,
    required this.message,
    required this.actionLabel,
    this.action,
  });

  final IconData icon;
  final String title;
  final String message;
  final String actionLabel;
  final VoidCallback? action;

  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.fromLTRB(16, 4, 16, 16),
    padding: const EdgeInsets.all(24),
    decoration: BoxDecoration(
      color: context.colorScheme.surfaceContainerLow,
      border: Border.all(color: context.colorScheme.outlineVariant),
      borderRadius: BorderRadius.circular(context.radius.md),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, color: context.colorScheme.onSurfaceVariant, size: 28),
        const SizedBox(height: 16),
        Semantics(
          liveRegion: true,
          child: Text(title, style: context.textTheme.titleLarge),
        ),
        const SizedBox(height: 8),
        Text(message, style: context.textTheme.bodyLarge),
        if (action != null) ...[
          const SizedBox(height: 16),
          OutlinedButton(onPressed: action, child: Text(actionLabel)),
        ],
      ],
    ),
  );
}
