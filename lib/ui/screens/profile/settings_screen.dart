// ignore_for_file: public_member_api_docs

import 'package:dio/dio.dart';
import 'package:lythaus/features/feed/application/discovery_settings.dart';
import 'package:lythaus/features/feed/presentation/company_screen.dart';
import 'package:lythaus/features/feed/presentation/discovery_settings_screen.dart';
import 'package:flutter/material.dart';
import 'package:lythaus/ui/components/reading_pane.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/application/auth_session_revision.dart';
import 'package:lythaus/features/profile/application/profile_providers.dart';
import 'package:lythaus/features/profile/presentation/presentation_preferences_section.dart';
import 'package:lythaus/ui/theme/spacing.dart';
import 'package:lythaus/features/notifications/presentation/notifications_settings_screen.dart';
import 'package:lythaus/features/notifications/presentation/notifications_screen.dart';
import 'package:lythaus/features/privacy/privacy_settings_screen.dart';
import 'package:lythaus/ui/screens/profile/account_security_screen.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:lythaus/features/authenticity/alpha_screen.dart';
import 'package:lythaus/features/support/support_feedback_config.dart';
import 'package:lythaus/features/support/presentation/support_feedback_screen.dart';

class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key});

  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  bool _savingTrustVisibility = false;
  CancelToken? _visibilitySave;

  @override
  void dispose() {
    _visibilitySave?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final currentUser = ref.watch(currentUserProvider);
    ref.listen(authSessionRevisionProvider, (previous, next) {
      if (previous != next) {
        _visibilitySave?.cancel();
        _visibilitySave = null;
        setState(() => _savingTrustVisibility = false);
      }
    });
    final profileState = currentUser == null
        ? null
        : ref.watch(ownerProfileProvider);
    final profile = profileState?.valueOrNull;
    final selectedVisibility = profile?.user.id == currentUser?.id
        ? profile?.user.trustPassportVisibility
        : null;
    final canSaveVisibility =
        currentUser != null &&
        selectedVisibility != null &&
        profileState?.isLoading == false &&
        profileState?.hasError == false &&
        !_savingTrustVisibility;

    return ReadingPane(
      child: Scaffold(
        appBar: AppBar(title: const Text('Settings')),
        body: ListTileTheme.merge(
          contentPadding: EdgeInsets.zero,
          minLeadingWidth: 20,
          horizontalTitleGap: Spacing.sm,
          titleTextStyle: Theme.of(context).textTheme.bodyMedium,
          subtitleTextStyle: Theme.of(context).textTheme.bodySmall,
          child: ListView(
            padding: const EdgeInsets.all(Spacing.md),
            children: [
              Semantics(
                container: true,
                header: true,
                child: Text(
                  'Account',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              ),
              const SizedBox(height: Spacing.sm),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.security_outlined),
                trailing: const Icon(Icons.chevron_right),
                title: const Text('Account security'),
                onTap: () {
                  final router = GoRouter.maybeOf(context);
                  if (router != null) {
                    router.go(
                      GoRouterState.of(
                        context,
                      ).uri.replace(path: '/settings/security').toString(),
                    );
                    return;
                  }
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const AccountSecurityScreen(),
                    ),
                  );
                },
              ),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.privacy_tip_outlined),
                trailing: const Icon(Icons.chevron_right),
                title: const Text('Privacy and your data'),
                subtitle: const Text(
                  'Visibility, data export, and account deletion',
                ),
                onTap: () {
                  final router = GoRouter.maybeOf(context);
                  if (router != null) {
                    router.go(
                      GoRouterState.of(
                        context,
                      ).uri.replace(path: '/settings/privacy').toString(),
                    );
                    return;
                  }
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const PrivacySettingsScreen(),
                    ),
                  );
                },
              ),
              const Divider(height: Spacing.xl),
              Semantics(
                container: true,
                header: true,
                child: Text(
                  'Activity and alerts',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              ),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.notifications_outlined),
                trailing: const Icon(Icons.chevron_right),
                title: const Text('Notification settings'),
                onTap: () {
                  final router = GoRouter.maybeOf(context);
                  if (router != null) {
                    router.go(
                      GoRouterState.of(
                        context,
                      ).uri.replace(path: '/settings/notifications').toString(),
                    );
                    return;
                  }
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const NotificationsSettingsScreen(),
                    ),
                  );
                },
              ),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.notifications_none),
                trailing: const Icon(Icons.chevron_right),
                title: const Text('Notifications'),
                onTap: () {
                  final router = GoRouter.maybeOf(context);
                  if (router != null) {
                    router.go('/notifications');
                  } else {
                    Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => const NotificationsScreen(),
                      ),
                    );
                  }
                },
              ),
              if (currentUser != null && supportFeedbackEnabled) ...<Widget>[
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.bug_report_outlined),
                  trailing: const Icon(Icons.chevron_right),
                  title: const Text('Report a problem'),
                  subtitle: const Text(
                    'Send a private bug report and follow its history',
                  ),
                  onTap: () => _openSupportEntry(context, 'problem'),
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(
                    Icons.lightbulb_outline,
                    color: Theme.of(context).colorScheme.primary,
                  ),
                  trailing: const Icon(Icons.chevron_right),
                  title: const Text('Help improve Lythaus'),
                  subtitle: const Text(
                    'Share a private idea and follow its history',
                  ),
                  onTap: () => _openSupportEntry(context, 'suggestion'),
                ),
              ],
              const Divider(height: Spacing.xl),
              const PresentationPreferencesSection(),
              ListTile(
                leading: const Icon(Icons.tune_rounded),
                trailing: const Icon(Icons.chevron_right),
                title: const Text('Personalise Discovery'),
                onTap: () => openDiscoverySettings(context),
              ),
              const Divider(height: Spacing.xl),
              Semantics(
                container: true,
                header: true,
                child: Text(
                  'Public profile',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              ),
              if (companyAccountsEnabled &&
                  currentUser != null &&
                  !currentUser.isTemporary)
                ListTile(
                  leading: const Icon(Icons.business_outlined),
                  trailing: const Icon(Icons.chevron_right),
                  title: const Text('Company account'),
                  onTap: () => Navigator.of(context).push<void>(
                    MaterialPageRoute<void>(
                      builder: (_) => const CompanyScreen(),
                    ),
                  ),
                ),
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Trust Passport visibility'),
                subtitle: Text(
                  currentUser == null
                      ? 'Sign in to manage what others see on your Trust Passport.'
                      : 'Choose how your Trust Passport appears to other users.',
                ),
              ),
              if (profileState?.isLoading == true)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: Spacing.sm),
                  child: Semantics(
                    liveRegion: true,
                    label: 'Loading saved profile visibility',
                    child: const ExcludeSemantics(
                      child: LinearProgressIndicator(minHeight: 2),
                    ),
                  ),
                ),
              if (profileState?.hasError == true) ...[
                Semantics(
                  liveRegion: true,
                  child: const Text('Unable to load your saved visibility.'),
                ),
                TextButton(
                  onPressed: () => ref.invalidate(ownerProfileProvider),
                  child: const Text('Retry visibility'),
                ),
              ],
              Wrap(
                spacing: Spacing.sm,
                runSpacing: Spacing.sm,
                children: [
                  for (final option in const {
                    'public_expanded': 'Public',
                    'public_minimal': 'Minimal',
                    'private': 'Private',
                  }.entries)
                    ChoiceChip(
                      label: Text(option.value),
                      selected: selectedVisibility == option.key,
                      onSelected: canSaveVisibility
                          ? (selected) {
                              if (selected) _updateTrustVisibility(option.key);
                            }
                          : null,
                    ),
                ],
              ),
              if (_savingTrustVisibility)
                Semantics(
                  liveRegion: true,
                  child: const Padding(
                    padding: EdgeInsets.symmetric(vertical: Spacing.sm),
                    child: Text('Saving visibility…'),
                  ),
                ),
              const SizedBox(height: Spacing.xs),
              Text(
                'This controls what others see on your profile. It does not change which posts appear in your feed.',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const Divider(height: Spacing.xl),
              if (currentUser != null) ...[
                Semantics(
                  container: true,
                  header: true,
                  child: Text(
                    'Experimental',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.image_search_outlined),
                  trailing: const Icon(Icons.chevron_right),
                  title: const Text('Private authenticity alpha'),
                  subtitle: const Text(
                    'Availability depends on your approved access.',
                  ),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const AuthenticityPrivateAlphaScreen(),
                    ),
                  ),
                ),
                const Divider(height: Spacing.xl),
              ],
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.help_outline),
                trailing: const Icon(Icons.open_in_new, size: 20),
                title: const Text('Help and support'),
                subtitle: const Text('Guidance, account help and policies'),
                onTap: () async {
                  try {
                    if (await launchUrl(Uri.https('lythaus.co', '/contact'))) {
                      return;
                    }
                  } catch (_) {}
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text(
                          'Visit lythaus.co/contact for account help.',
                        ),
                      ),
                    );
                  }
                },
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _updateTrustVisibility(String visibility) async {
    final user = ref.read(currentUserProvider);
    if (user == null || _savingTrustVisibility) {
      return;
    }
    final cancelToken = CancelToken();
    final session = ref.read(authSessionRevisionProvider.notifier);
    final revision = session.revision;
    final stop = session.cancelOnChange(cancelToken.cancel);
    _visibilitySave = cancelToken;
    setState(() => _savingTrustVisibility = true);
    bool isCurrentSave() =>
        mounted &&
        identical(_visibilitySave, cancelToken) &&
        !cancelToken.isCancelled &&
        session.revision == revision &&
        ref.read(currentUserProvider)?.id == user.id;
    try {
      final token = await Future.any<String?>([
        ref.read(jwtProvider.future),
        cancelToken.whenCancel.then<String?>((error) => throw error),
      ]);
      if (!mounted || !isCurrentSave()) return;
      if (token == null || token.isEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Sign in to update trust visibility.')),
        );
        return;
      }
      final saved = await ref
          .read(profilePreferencesServiceProvider)
          .updateTrustPassportVisibility(
            accessToken: token,
            visibility: visibility,
            cancelToken: cancelToken,
          );
      if (!mounted || !isCurrentSave()) return;
      if (saved.user.id != user.id ||
          saved.user.trustPassportVisibility != visibility) {
        throw const FormatException('Invalid saved visibility');
      }
      invalidateOwnerProfileProjections(ref, user.id);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Profile visibility saved.')),
      );
    } on DioException catch (error) {
      final message = error.response?.statusCode == 429
          ? 'Too many profile updates. Please wait before trying again.'
          : 'Unable to update trust visibility.';
      if (mounted && isCurrentSave() && !CancelToken.isCancel(error)) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(message)));
      }
    } catch (_) {
      if (mounted && isCurrentSave()) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Unable to update trust visibility.')),
        );
      }
    } finally {
      stop();
      if (mounted && identical(_visibilitySave, cancelToken)) {
        _visibilitySave = null;
        setState(() => _savingTrustVisibility = false);
      }
    }
  }

  void _openSupportEntry(BuildContext context, String kind) {
    final destination = kind == 'problem' ? 'problems' : 'suggestions';
    final router = GoRouter.maybeOf(context);
    if (router != null) {
      router.go('/settings/support/$destination');
      return;
    }
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => SupportFeedbackScreen(initialKind: kind),
      ),
    );
  }
}
