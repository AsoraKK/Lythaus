import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lythaus/private_beta/reader.dart';

const _origin = 'https://app.lythaus.co';
const _session = '/api/beta/session';
const _feed = '/api/feed/discover?limit=25';
const _closed = 'Private beta access is required';
const _story = {
  'id': 'first',
  'publishedAt': '2026-08-03T08:00:00Z',
  'authorDisplayName': 'Avery Carter',
  'body': 'Notes from the public hearing.',
  'topic': 'Local',
  'publicLabel': 'Human-authored',
};
const _other = {
  'id': 'second',
  'publishedAt': '2026-08-02T08:00:00Z',
  'authorHandle': 'fieldnotes',
  'body': 'A week in the forest.',
  'topic': 'Nature',
  'publicLabel': 'AI-assisted',
};

http.Response _json(Object value) => http.Response(
  jsonEncode(value),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

class _Browser {
  final requests = <String>[];
  bool active = true;
  bool signedOut = false;
  Duration validity = const Duration(hours: 1);
  http.Response? sessionOverride;
  http.Response page = _json({
    'items': [_story],
    'nextCursor': null,
  });
  Future<http.Response>? pending;

  http.Client _client() {
    return MockClient((request) async {
      expectSync(request.method, 'GET');
      expectSync(request.url.origin, _origin);
      expectSync(request.followRedirects, isFalse);
      expectSync(request.headers.containsKey('authorization'), isFalse);
      expectSync(request.headers['cache-control'], 'no-store');
      final path = request.url.toString().substring(_origin.length);
      requests.add(path);
      if (path == _session) {
        return sessionOverride ??
            _json({
              'active': active,
              'expiresAt': DateTime.now()
                  .toUtc()
                  .add(validity)
                  .toIso8601String(),
            });
      }
      expectSync(path, startsWith(_feed));
      return pending ?? Future.value(page);
    });
  }

  Future<void> open(WidgetTester tester, {String origin = _origin}) async {
    await tester.pumpWidget(
      PrivateBetaReader(
        origin: origin,
        clientFactory: _client,
        signOut: () => signedOut = true,
      ),
    );
    await tester.pumpAndSettle();
  }
}

void main() {
  testWidgets('an invited reader can open a story and return', (tester) async {
    final browser = _Browser();
    await browser.open(tester);
    expect(browser.requests, [_session, _feed]);
    expect(find.text('Private beta'), findsOneWidget);
    expect(find.text('Avery Carter'), findsOneWidget);
    expect(find.textContaining('Human-authored'), findsOneWidget);
    expect(find.text('Sign in'), findsNothing);
    expect(find.text('Create'), findsNothing);
    await tester.tap(find.text('Read story'));
    await tester.pumpAndSettle();
    final body = tester.widget<Text>(find.text(_story['body']!));
    expect(body.maxLines, isNull);
    await tester.tap(find.text('Back to Discovery'));
    await tester.pumpAndSettle();
    expect(find.text('Discovery'), findsOneWidget);
    expect(browser.requests, [_session, _feed]);
  });

  testWidgets('a closed session cannot request any stories', (tester) async {
    final browser = _Browser()..active = false;
    await browser.open(tester);
    expect(find.text(_closed), findsOneWidget);
    expect(browser.requests, [_session]);
    browser.active = true;
    await tester.tap(find.text('Check access again'));
    await tester.pumpAndSettle();
    expect(browser.requests, [_session, _session, _feed]);
  });

  testWidgets('an alternate Pages hostname sends no requests', (tester) async {
    final browser = _Browser();
    await browser.open(tester, origin: 'https://preview.example.org');
    expect(browser.requests, isEmpty);
    expect(find.text(_closed), findsOneWidget);
  });

  testWidgets('expired admission fails before Discovery loads', (tester) async {
    final browser = _Browser()..validity = const Duration(seconds: -1);
    await browser.open(tester);
    expect(browser.requests, [_session]);
    expect(find.text(_closed), findsOneWidget);
  });

  testWidgets('expiry clears the feed without waiting for a poll', (
    tester,
  ) async {
    final browser = _Browser()..validity = const Duration(seconds: 4);
    await browser.open(tester);
    await tester.pump(const Duration(seconds: 5));
    expect(find.text(_closed), findsOneWidget);
    expect(find.text(_story['body']!), findsNothing);
    expect(browser.requests, [_session, _feed]);
  });

  testWidgets('a revoked session removes the open story', (tester) async {
    final browser = _Browser();
    await browser.open(tester);
    await tester.tap(find.text('Read story'));
    await tester.pumpAndSettle();
    browser.sessionOverride = http.Response('Denied', 403);
    await tester.pump(const Duration(seconds: 20));
    await tester.pumpAndSettle();
    expect(find.text(_story['body']!), findsNothing);
    expect(find.text('Back to Discovery'), findsNothing);
    expect(find.text(_closed), findsOneWidget);
    expect(browser.requests, [_session, _feed, _session]);
  });

  testWidgets('a late page cannot restore a revoked feed', (tester) async {
    final browser = _Browser();
    await browser.open(tester);
    final late = Completer<http.Response>();
    browser.pending = late.future;
    browser.active = false;
    await tester.pump(const Duration(seconds: 17));
    await tester.tap(find.byTooltip('Refresh stories'));
    await tester.pump(const Duration(seconds: 4));
    late.complete(browser.page);
    await tester.pumpAndSettle();
    expect(browser.requests, [_session, _feed, _feed, _session]);
    expect(find.text(_closed), findsOneWidget);
    expect(find.text(_story['body']!), findsNothing);
  });

  testWidgets('hiding clears content and resume rechecks admission', (
    tester,
  ) async {
    final browser = _Browser();
    await browser.open(tester);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump();
    expect(find.text(_story['body']!), findsNothing);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    browser.active = false;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(find.text(_closed), findsOneWidget);
    expect(browser.requests, [_session, _feed, _session]);
  });

  testWidgets('sign out clears content and stops background checks', (
    tester,
  ) async {
    final browser = _Browser();
    await browser.open(tester);
    await tester.tap(find.byTooltip('Sign out'));
    await tester.pump(const Duration(minutes: 1));
    expect(browser.signedOut, isTrue);
    expect(find.text(_story['body']!), findsNothing);
    expect(browser.requests, [_session, _feed]);
  });

  testWidgets('empty Discovery provides a real refresh', (tester) async {
    final browser = _Browser()
      ..page = _json({'items': <Object>[], 'nextCursor': null});
    await browser.open(tester);
    expect(find.text('No stories yet'), findsOneWidget);
    expect(find.text('Read story'), findsNothing);
    browser.page = _json({
      'items': [_story],
    });
    await tester.tap(find.text('Refresh Discovery'));
    await tester.pumpAndSettle();
    expect(find.text(_story['body']!), findsOneWidget);
    expect(browser.requests, [_session, _feed, _feed]);
  });

  testWidgets('pagination and filters work without sending settings', (
    tester,
  ) async {
    final browser = _Browser()
      ..page = _json({
        'items': [_story],
        'nextCursor': 'next_page',
      });
    await browser.open(tester);
    browser.page = _json({
      'items': [_other],
    });
    await tester.tap(find.text('Load more stories'));
    await tester.pumpAndSettle();
    expect(find.text('@fieldnotes'), findsOneWidget);
    await tester.tap(find.byTooltip('Discovery settings'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Nature'));
    await tester.pumpAndSettle();
    expect(find.text(_story['body']!), findsNothing);
    expect(find.text(_other['body']!), findsOneWidget);
    await tester.tap(find.text('Human-authored only'));
    await tester.pumpAndSettle();
    expect(find.text('No matches yet'), findsOneWidget);
    await tester.tap(find.text('Clear filters'));
    await tester.pumpAndSettle();
    expect(find.text(_story['body']!), findsOneWidget);
    expect(browser.requests, [_session, _feed, '$_feed&cursor=next_page']);
  });

  testWidgets('a login page returned for feed access clears content', (
    tester,
  ) async {
    final browser = _Browser();
    await browser.open(tester);
    browser.page = http.Response('<html>Access</html>', 200);
    await tester.tap(find.byTooltip('Refresh stories'));
    await tester.pumpAndSettle();
    expect(find.text(_closed), findsOneWidget);
    expect(find.text(_story['body']!), findsNothing);
  });
}
