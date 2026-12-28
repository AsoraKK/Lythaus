import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lythaus/ui/components/sign_in_required.dart';

void main() {
  for (final (destination, expected) in [
    ('/post/42?comment=7', '/post/42?comment=7'),
    ('https://example.org/', '/'),
  ]) {
    testWidgets('account entry safely handles a return to $destination', (
      tester,
    ) async {
      final router = GoRouter(
        routes: [
          GoRoute(
            path: '/',
            builder: (_, _) => Scaffold(
              body: SignInRequired(
                message: 'Sign in to comment',
                returnTo: destination,
              ),
            ),
          ),
          GoRoute(
            path: '/login',
            builder: (_, _) => const Scaffold(body: Text('Account entry')),
          ),
        ],
      );
      addTearDown(router.dispose);
      await tester.pumpWidget(MaterialApp.router(routerConfig: router));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Sign in'));
      await tester.pumpAndSettle();
      expect(find.text('Account entry'), findsOneWidget);
      expect(router.routeInformationProvider.value.uri.queryParameters, {
        'entry': '1',
        'returnTo': expected,
      });
    });
  }
}
