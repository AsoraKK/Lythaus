/// Web entry point for the Access-protected, read-only beta.
library;

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:lythaus/core/config/startup_presentation.dart';
import 'package:lythaus/private_beta/reader.dart';
import 'package:web/web.dart' as web;

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  deferStartupPresentation();
  runApp(
    PrivateBetaReader(
      origin: web.window.location.origin,
      clientFactory: http.Client.new,
      signOut: () => web.window.location.replace('/cdn-cgi/access/logout'),
    ),
  );
  WidgetsBinding.instance.addPostFrameCallback((_) {
    dismissStartupPresentation();
  });
}
