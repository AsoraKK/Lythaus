// Browser-only entry point. Run explicitly with:
// flutter test --platform chrome --no-pub test/browser/platform_bindings.dart
import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_web_plugins/url_strategy.dart';
import 'package:http/browser_client.dart';
import 'package:lythaus/core/config/environment_config.dart';
import 'package:lythaus/core/config/startup_presentation_web.dart';
import 'package:lythaus/core/config/web_release_update_bridge_web.dart';
import 'package:lythaus/core/network/dio_client_adapter_web.dart';
import 'package:lythaus/core/routing/invite_location_scrubber_web.dart';
import 'package:lythaus/core/routing/url_strategy_web.dart';
import 'package:lythaus/core/security/cert_pinning_web.dart';
import 'package:lythaus/design_system/widgets/loading_motion_preference_web.dart';
import 'package:lythaus/features/auth/application/session_platform_web.dart';
import 'package:lythaus/features/feed/application/content_recovery_lock_web.dart';
import 'package:web/web.dart' as web;

// Restore each temporary bridge even if an assertion fails.
void _replaceGlobal(String name, JSAny? value) {
  final existed = globalContext.has(name);
  final original = globalContext[name];
  addTearDown(() {
    if (existed) {
      globalContext[name] = original;
    } else {
      globalContext.delete(name.toJS);
    }
  });
  globalContext[name] = value;
}

class _Transport extends Fake implements HttpClientAdapter {
  final response = ResponseBody.fromString('synthetic', 200);
  RequestOptions? received;
  bool forced = false;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    received = options;
    return response;
  }

  @override
  void close({bool force = false}) => forced = force;
}

void main() {
  group('browser routing', () {
    final history = web.window.history;

    setUp(() {
      final originalUrl = web.window.location.href;
      final originalState = history.state;
      addTearDown(() => history.replaceState(originalState, '', originalUrl));
    });

    test(
      'captures the fragment once and replaces the current entry in place',
      () {
        history.replaceState(
          'route-state'.toJS,
          '',
          '/invite?from=test#token=example%2Bvalue',
        );
        final entries = history.length;
        expect(inviteCodeFromBrowserLocation(), 'example+value');
        expect(browserInvitePathNeedsScrubbing(), isFalse);
        scrubInviteCodeFromBrowserUrl();
        expect(web.window.location.pathname, '/invite');
        expect(web.window.location.hash, isEmpty);
        expect(web.window.location.search, isEmpty);
        expect(inviteCodeFromBrowserLocation(), isNull);
        expect(history.length, entries);
        expect((history.state as JSString).toDart, 'route-state');
      },
    );

    test('legacy path is scrubbed and unrelated locations remain intact', () {
      history.replaceState(null, '', '/invite/sample#token=ignored');
      expect(browserInvitePathNeedsScrubbing(), isTrue);
      expect(inviteCodeFromBrowserLocation(), isNull);
      scrubInviteCodeFromBrowserUrl();
      expect(web.window.location.pathname, '/invite');
      expect(browserInvitePathNeedsScrubbing(), isFalse);
      for (final path in [
        '/invite?token=query',
        '/invite#token=',
        '/invite#other=value',
        '/invite#token=%FF',
        '/invites/preview?tab=one#token=example',
      ]) {
        history.replaceState(null, '', path);
        expect(inviteCodeFromBrowserLocation(), isNull);
      }
      final before = web.window.location.href;
      scrubInviteCodeFromBrowserUrl();
      expect(web.window.location.href, before);
    });

    test('path routes keep query parameters and exclude fragments', () {
      final base = web.HTMLBaseElement()..href = '/';
      web.document.head!.prepend(base);
      addTearDown(() => base.remove());
      history.replaceState(null, '', '/search?q=local#section');
      configureAppUrlStrategy();
      expect(urlStrategy, isA<PathUrlStrategy>());
      expect(urlStrategy!.getPath(), '/search?q=local');
      expect(urlStrategy!.prepareExternalUrl('/invite'), '/invite');
    });
  });

  group('browser sign-out', () {
    const marker = 'lythaus-session-logout-pending';
    test(
      'the client uses browser credentials and only a pending marker persists',
      () {
        final client = createSessionClient();
        addTearDown(client.close);
        expect((client as BrowserClient).withCredentials, isTrue);
        final storage = web.window.localStorage;
        final previous = storage.getItem(marker);
        addTearDown(() {
          markBrowserLogout(false);
          if (previous != null) storage.setItem(marker, previous);
        });
        markBrowserLogout(false);
        final count = storage.length;
        storage.setItem(marker, '1');
        expect(pendingBrowserLogout(), isTrue);
        markBrowserLogout(false);
        expect(pendingBrowserLogout(), isFalse);
        markBrowserLogout(true);
        expect(storage.length, count + 1);
        expect(storage.getItem(marker), matches(RegExp(r'^\d+$')));
        storage.removeItem(marker);
        expect(pendingBrowserLogout(), isTrue);
        markBrowserLogout(false);
        expect(pendingBrowserLogout(), isFalse);
        expect(storage.length, count);
      },
    );

    test('only new sign-out markers wake listening tabs', () async {
      var events = 0;
      final subscription = browserSignOutEvents().listen((_) => events++);
      addTearDown(subscription.cancel);
      void send(String key, String? value) {
        web.window.dispatchEvent(
          web.StorageEvent(
            'storage',
            web.StorageEventInit(key: key, newValue: value),
          ),
        );
      }

      send('other', '1');
      send(marker, null);
      await Future<void>.delayed(Duration.zero);
      expect(events, 0);
      send(marker, '1');
      await Future<void>.delayed(Duration.zero);
      expect(events, 1);
      await subscription.cancel();
      send(marker, '2');
      await Future<void>.delayed(Duration.zero);
      expect(events, 1);
    });
  });

  for (final session in [true, false]) {
    final scope = session ? 'session rotation' : 'draft recovery';
    Future<int> lock(Future<int> Function() action) => session
        ? withSessionLock(action)
        : withContentRecoveryLock(Object(), action);

    test(
      '$scope serialises competing actions and releases after failure',
      () async {
        final entered = Completer<void>();
        final release = Completer<void>();
        final order = <String>[];
        final first = lock(() async {
          order.add('start');
          entered.complete();
          await release.future;
          order.add('finish');
          return 1;
        });
        await entered.future;
        final second = lock(() async {
          order.add('next');
          return 2;
        });
        try {
          final snapshot = await web.window.navigator.locks.query().toDart;
          final name = session
              ? 'lythaus-auth-session-v1'
              : 'lythaus-content-recovery-v1';
          expect(
            snapshot.held.toDart.map((entry) => entry.name),
            contains(name),
          );
          expect(
            snapshot.pending.toDart.map((entry) => entry.name),
            contains(name),
          );
          expect(order, ['start']);
        } finally {
          release.complete();
        }
        expect(await Future.wait([first, second]), [1, 2]);
        expect(order, ['start', 'finish', 'next']);
        final error = StateError('synthetic failure');
        await expectLater(lock(() async => throw error), throwsA(same(error)));
        expect(await lock(() async => 3), 3);
      },
    );
  }

  test('motion preference follows the media query until disposed', () {
    final media = web.EventTarget()..['matches'] = true.toJS;
    String? query;
    _replaceGlobal(
      'matchMedia',
      ((String value) {
        query = value;
        return media;
      }).toJS,
    );
    final preference = LoadingMotionPreference();
    expect(query, '(prefers-reduced-motion: reduce)');
    expect(preference.value, isTrue);
    final changes = <bool>[];
    preference.addListener(() => changes.add(preference.value));
    void change(bool next) {
      media['matches'] = next.toJS;
      media.dispatchEvent(web.Event('change'));
    }

    change(false);
    change(false);
    expect(changes, [false]);
    preference.dispose();
    change(true);
    expect(preference.value, isFalse);
  });

  test('startup and reload gates call optional HTML integrations', () {
    final calls = <String>[];
    _replaceGlobal('lythausStartupReady', null);
    _replaceGlobal('lythausStartupDeferred', null);
    _replaceGlobal('lythausReleaseUpdates', null);
    deferStartupPresentation();
    dismissStartupPresentation();
    setWebReleaseCanReload(false);
    globalContext['lythausStartupReady'] = (() {
      calls.add('ready');
    }).toJS;
    globalContext['lythausStartupDeferred'] = (() {
      calls.add('defer');
    }).toJS;
    globalContext['lythausReleaseUpdates'] = JSObject()
      ..['setCanReload'] = ((bool allowed) {
        calls.add('reload $allowed');
      }).toJS;
    deferStartupPresentation();
    setWebReleaseCanReload(false);
    dismissStartupPresentation();
    setWebReleaseCanReload(true);
    expect(calls, ['defer', 'reload false', 'ready', 'reload true']);
  });

  test(
    'web transport keeps the browser adapter and forwards the request unchanged',
    () async {
      const origin = 'https://app.invalid';
      final dio = createPinnedDio(baseUrl: origin);
      addTearDown(dio.close);
      final browserAdapter = dio.httpClientAdapter;
      configureSecureHttpClientAdapter(
        dio,
        EnvironmentConfig.configForEnvironment(Environment.production),
        origin,
      );
      expect(dio.httpClientAdapter, same(browserAdapter));
      expect(dio.options.baseUrl, origin);
      final transport = _Transport();
      final wrapper = PinnedCertHttpClientAdapter(transport);
      final options = RequestOptions(path: '/fixture', baseUrl: origin);
      expect(
        await wrapper.fetch(options, null, null),
        same(transport.response),
      );
      expect(transport.received, same(options));
      wrapper.close(force: true);
      expect(transport.forced, isTrue);
      for (final type in [
        DioExceptionType.connectionError,
        DioExceptionType.badCertificate,
        DioExceptionType.receiveTimeout,
      ]) {
        expect(
          isPinValidationError(
            DioException(requestOptions: options, type: type),
          ),
          isFalse,
        );
      }
      PinnedCertHttpClientAdapter.production().close();
    },
  );
}
