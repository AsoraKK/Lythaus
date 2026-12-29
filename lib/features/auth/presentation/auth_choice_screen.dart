// ignore_for_file: public_member_api_docs

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:lythaus/ui/components/reading_pane.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter/scheduler.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:lythaus/core/analytics/analytics_client.dart';
import 'package:lythaus/core/analytics/analytics_events.dart';
import 'package:lythaus/core/analytics/analytics_providers.dart';
import 'package:lythaus/core/security/device_integrity_guard.dart';
import 'package:lythaus/design_system/components/lyth_button.dart';
import 'package:lythaus/design_system/theme/theme_build_context_x.dart';
import 'package:lythaus/design_system/widgets/lyth_loading_wordmark.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/auth/domain/auth_failure.dart';
import 'package:lythaus/features/auth/domain/password_policy.dart';
import 'package:lythaus/features/auth/presentation/invite_redeem_screen.dart';
import 'package:lythaus/screens/security_debug_screen.dart';

class AuthChoiceScreen extends ConsumerStatefulWidget {
  const AuthChoiceScreen({
    super.key,
    this.launchAuthPage,
    this.onSignedIn,
    this.onContinueAsGuest,
  });

  final Future<bool> Function(Uri)? launchAuthPage;
  final VoidCallback? onSignedIn;
  final VoidCallback? onContinueAsGuest;

  @override
  ConsumerState<AuthChoiceScreen> createState() => _AuthChoiceScreenState();
}

class _AuthChoiceScreenState extends ConsumerState<AuthChoiceScreen> {
  static const _accountHost = bool.fromEnvironment('RESTRICTED_OWNER')
      ? 'app.lythaus.co'
      : 'lythaus.co';
  static final _signupUri = invitationsOnly
      ? Uri.https('lythaus.co', '/').replace(fragment: 'waitlist')
      : Uri.https(_accountHost, '/signup');
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  late final AnalyticsClient _analyticsClient;
  bool _screenViewLogged = false;
  bool _obscurePassword = true;
  bool _isSecondaryPending = false;
  bool _isSignInPending = false;

  bool get _isBusy =>
      ref.read(authStateProvider).isLoading ||
      _isSecondaryPending ||
      _isSignInPending;

  Future<void> _runSecondaryAction(Future<void> Function() action) async {
    if (_isBusy) return;
    FocusScope.of(context).unfocus();
    setState(() => _isSecondaryPending = true);
    try {
      await action();
    } finally {
      if (mounted) setState(() => _isSecondaryPending = false);
    }
  }

  @override
  void initState() {
    super.initState();
    _analyticsClient = ref.read(analyticsClientProvider);
    SchedulerBinding.instance.addPostFrameCallback((_) => _logScreenView());
  }

  @override
  void dispose() {
    _emailController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  void _logScreenView() {
    if (_screenViewLogged) return;
    _track(
      AnalyticsEvents.screenView,
      properties: {
        AnalyticsEvents.propScreenName: 'auth_choice',
        AnalyticsEvents.propReferrer: 'app_entry',
      },
    );
    _screenViewLogged = true;
  }

  void _track(String event, {Map<String, Object?>? properties}) {
    unawaited(
      Future<void>.sync(
        () => _analyticsClient.logEvent(event, properties: properties),
      ).timeout(const Duration(seconds: 2)).catchError((Object _) {}),
    );
  }

  Future<bool> _launch(Uri uri) =>
      (widget.launchAuthPage?.call(uri) ??
              launchUrl(
                uri,
                mode: kIsWeb
                    ? LaunchMode.platformDefault
                    : LaunchMode.externalApplication,
                webOnlyWindowName: kIsWeb ? '_self' : null,
              ))
          .timeout(const Duration(seconds: 10));

  Future<void> _handleEmailSignIn() async {
    if (_isBusy) return;
    FocusScope.of(context).unfocus();
    final email = _emailController.text.trim();
    final password = _passwordController.text;
    if (!_isValidEmail(email) || !PasswordPolicy.acceptsLogin(password)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Enter a valid email and your existing password.'),
        ),
      );
      return;
    }
    _track(
      AnalyticsEvents.authStarted,
      properties: {AnalyticsEvents.propMethod: 'email'},
    );
    if (!mounted) return;
    setState(() => _isSignInPending = true);
    try {
      await runWithDeviceGuard(
        context,
        ref,
        IntegrityUseCase.signIn,
        () => ref
            .read(authStateProvider.notifier)
            .signInWithEmail(email, password),
      );
    } finally {
      if (mounted) setState(() => _isSignInPending = false);
    }
    if (!mounted) return;
    if (ref.read(authStateProvider).valueOrNull != null) {
      _track(
        AnalyticsEvents.authCompleted,
        properties: {
          AnalyticsEvents.propMethod: 'email',
          AnalyticsEvents.propIsNewUser: false,
        },
      );
      widget.onSignedIn?.call();
    }
  }

  Future<void> _handleGuestContinue() async {
    _track(
      AnalyticsEvents.authChoiceSelected,
      properties: {AnalyticsEvents.propMethod: 'guest'},
    );
    await ref.read(authStateProvider.notifier).continueAsGuest();
    if (!mounted) return;
    _track(
      AnalyticsEvents.authCompleted,
      properties: {
        AnalyticsEvents.propMethod: 'guest',
        AnalyticsEvents.propIsNewUser: false,
      },
    );
    widget.onContinueAsGuest?.call();
  }

  bool _isValidEmail(String value) {
    return value.length <= 320 &&
        RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(value);
  }

  Future<void> _openPasswordReset() async {
    final uri = Uri.https(_accountHost, '/forgot-password');
    try {
      final opened = await _launch(uri);
      if (!opened && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Unable to open password recovery.')),
        );
      }
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Unable to open password recovery.')),
      );
    }
  }

  Future<void> _openResendVerification() async {
    final uri = Uri.https(_accountHost, '/resend-verification');
    try {
      final opened = await _launch(uri);
      if (!opened && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Unable to open email verification.')),
        );
      }
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Unable to open email verification.')),
      );
    }
  }

  Future<void> _handleResendVerificationEmail() async {
    _track(
      AnalyticsEvents.authStarted,
      properties: {AnalyticsEvents.propMethod: 'resend_verification'},
    );
    await _openResendVerification();
  }

  Future<void> _openSignup() async {
    try {
      if (await _launch(_signupUri)) return;
    } catch (_) {
      // The bounded launch failure is reported below.
    }
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            invitationsOnly
                ? 'Unable to open the waitlist.'
                : 'Unable to open account creation.',
          ),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final authState = ref.watch(authStateProvider);
    final error = authState.hasError
        ? (authState.error is AuthFailure
              ? (authState.error! as AuthFailure).message
              : 'Unable to sign in. Check your details and connection, then try again.')
        : null;
    final isBusy = _isBusy;
    final isRestoringSession = authState.isLoading && !_isSignInPending;
    return ReadingPane(
      child: Scaffold(
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Padding(
                  padding: EdgeInsets.symmetric(
                    horizontal: context.spacing.xxl,
                    vertical: context.spacing.xxl,
                  ),
                  child: AutofillGroup(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Semantics(
                          container: true,
                          explicitChildNodes: true,
                          liveRegion: _isSignInPending,
                          label: _isSignInPending ? 'Signing in…' : null,
                          child: LythLoadingWordmark(
                            active:
                                (authState.isLoading || _isSignInPending) &&
                                !authState.hasError,
                          ),
                        ),
                        const SizedBox(height: 12),
                        Text(
                          invitationsOnly
                              ? 'Sign in to Lythaus'
                              : 'Welcome back',
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.headlineSmall
                              ?.copyWith(fontWeight: FontWeight.w600),
                        ),
                        Visibility(
                          visible: isRestoringSession,
                          maintainSize: true,
                          maintainState: true,
                          maintainAnimation: true,
                          child: Padding(
                            padding: EdgeInsets.only(top: context.spacing.sm),
                            child: Semantics(
                              liveRegion: true,
                              child: const Text(
                                'Checking your session…',
                                textAlign: TextAlign.center,
                              ),
                            ),
                          ),
                        ),
                        SizedBox(height: context.spacing.lg),
                        TextField(
                          controller: _emailController,
                          enabled: !isBusy,
                          keyboardType: TextInputType.emailAddress,
                          autocorrect: false,
                          autofillHints: const [AutofillHints.email],
                          textInputAction: TextInputAction.next,
                          decoration: const InputDecoration(
                            labelText: 'Email',
                            prefixIcon: Icon(Icons.email_outlined),
                            border: OutlineInputBorder(),
                          ),
                        ),
                        const SizedBox(height: 12),
                        TextField(
                          controller: _passwordController,
                          enabled: !isBusy,
                          obscureText: _obscurePassword,
                          autocorrect: false,
                          enableSuggestions: false,
                          textInputAction: TextInputAction.done,
                          autofillHints: const [AutofillHints.password],
                          onSubmitted: (_) => _handleEmailSignIn(),
                          decoration: InputDecoration(
                            labelText: 'Password',
                            prefixIcon: const Icon(Icons.lock_outline),
                            border: const OutlineInputBorder(),
                            suffixIcon: IconButton(
                              tooltip: _obscurePassword
                                  ? 'Show password'
                                  : 'Hide password',
                              onPressed: isBusy
                                  ? null
                                  : () => setState(
                                      () =>
                                          _obscurePassword = !_obscurePassword,
                                    ),
                              icon: Icon(
                                _obscurePassword
                                    ? Icons.visibility_outlined
                                    : Icons.visibility_off_outlined,
                              ),
                            ),
                          ),
                        ),
                        if (error != null) ...[
                          const SizedBox(height: 12),
                          Semantics(
                            liveRegion: true,
                            child: Text(
                              error,
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                color: Theme.of(context).colorScheme.error,
                              ),
                            ),
                          ),
                        ],
                        SizedBox(height: context.spacing.lg),
                        LythButton.primary(
                          label: _isSignInPending
                              ? 'Signing in…'
                              : 'Sign in with email',
                          icon: Icons.login,
                          onPressed: isBusy ? null : _handleEmailSignIn,
                        ),
                        LythButton.tertiary(
                          label: 'Forgot password?',
                          onPressed: isBusy
                              ? null
                              : () => _runSecondaryAction(_openPasswordReset),
                        ),
                        SizedBox(height: context.spacing.sm),
                        if (invitationsOnly) ...[
                          LythButton.secondary(
                            label: 'Use an invitation code',
                            onPressed: isBusy
                                ? null
                                : () => context.go('/invite'),
                          ),
                          LythButton.tertiary(
                            label: 'Join the waitlist',
                            onPressed: isBusy
                                ? null
                                : () => _runSecondaryAction(_openSignup),
                          ),
                        ] else ...[
                          LythButton.secondary(
                            label: 'Create account',
                            onPressed: isBusy
                                ? null
                                : () => _runSecondaryAction(_openSignup),
                          ),
                          LythButton.tertiary(
                            label: 'Continue as guest',
                            onPressed: isBusy
                                ? null
                                : () =>
                                      _runSecondaryAction(_handleGuestContinue),
                          ),
                          SizedBox(height: context.spacing.sm),
                          ExpansionTile(
                            title: const Text('Verification & invites'),
                            tilePadding: EdgeInsets.symmetric(
                              horizontal: context.spacing.sm,
                            ),
                            children: [
                              LythButton.tertiary(
                                label: 'Resend verification email',
                                onPressed: isBusy
                                    ? null
                                    : () => _runSecondaryAction(
                                        _handleResendVerificationEmail,
                                      ),
                              ),
                              LythButton.tertiary(
                                label: 'Redeem invite',
                                onPressed: isBusy
                                    ? null
                                    : () => _runSecondaryAction(() async {
                                        await Navigator.of(context).push(
                                          MaterialPageRoute<void>(
                                            builder: (_) =>
                                                const InviteRedeemScreen(),
                                          ),
                                        );
                                      }),
                              ),
                            ],
                          ),
                        ],
                        if (kDebugMode) ...[
                          const SizedBox(height: 12),
                          LythButton.secondary(
                            label: 'Security Debug',
                            onPressed: () => Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => const SecurityDebugScreen(),
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
