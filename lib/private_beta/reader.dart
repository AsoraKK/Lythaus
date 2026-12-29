/// Isolated reader with no account, authoring, or member dependencies.
library;

import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:lythaus/design_system/index.dart';

part 'discovery.dart';
part 'reader_api.dart';

/// Keeps protected views mounted only during an active Access session.
class PrivateBetaReader extends StatelessWidget {
  /// Creates the reader for the current page origin.
  const PrivateBetaReader({
    super.key,
    required this.origin,
    required this.clientFactory,
    required this.signOut,
  });

  /// Actual browser origin. Alternative Pages hosts must stay closed.
  final String origin;

  /// Each admission attempt has an independent, disposable transport.
  final http.Client Function() clientFactory;

  /// Navigates away to Cloudflare Access after clearing local state.
  final VoidCallback signOut;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Lythaus',
      theme: LythausTheme.light(),
      darkTheme: LythausTheme.dark(),
      themeAnimationDuration: Duration.zero,
      home: _Gate(reader: this),
    );
  }
}

class _Gate extends StatefulWidget {
  const _Gate({required this.reader});
  final PrivateBetaReader reader;

  @override
  State<_Gate> createState() => _GateState();
}

class _GateState extends State<_Gate> with WidgetsBindingObserver {
  _ReaderApi? _api;
  DateTime? _expires;
  Timer? _poll;
  Timer? _deadline;
  bool _signedOut = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _open();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _clear();
    super.dispose();
  }

  void _clear() {
    _poll?.cancel();
    _deadline?.cancel();
    _api?.client.close();
    _api = null;
    _expires = null;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _open();
    } else {
      // Clear while Flutter can still paint the inactive frame. A hidden
      // browser tab may suspend rendering until it becomes visible again.
      setState(_clear);
    }
  }

  void _open() {
    if (_signedOut || widget.reader.origin != _ReaderApi.origin) {
      return;
    }
    final api = _ReaderApi(widget.reader.clientFactory());
    setState(() {
      _clear();
      _api = api;
    });
    unawaited(_check(api));
  }

  void _close(_ReaderApi api) {
    if (mounted && identical(_api, api)) {
      setState(_clear);
    }
  }

  Future<void> _check(_ReaderApi api) async {
    try {
      final expires = await api.session();
      if (!mounted || !identical(api, _api)) {
        return;
      }
      final remaining = expires.difference(DateTime.now());
      if (remaining <= Duration.zero) {
        _close(api);
        return;
      }
      _deadline?.cancel();
      _deadline = Timer(remaining, () => _close(api));
      _poll = Timer(const Duration(seconds: 20), () => _check(api));
      setState(() => _expires = expires);
    } on Exception {
      _close(api);
    }
  }

  void _logout() {
    _signedOut = true;
    setState(_clear);
    widget.reader.signOut();
  }

  @override
  Widget build(BuildContext context) {
    final api = _api;
    final expires = _expires;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Row(
                      children: [
                        const Flexible(
                          child: FittedBox(
                            child: LythWordmark(size: LythWordmarkSize.small),
                          ),
                        ),
                        const SizedBox(width: 16),
                        Expanded(
                          child: Text(
                            'Private beta',
                            style: Theme.of(context).textTheme.labelLarge,
                          ),
                        ),
                        IconButton(
                          tooltip: 'Sign out',
                          onPressed: _logout,
                          icon: const Icon(Icons.logout),
                        ),
                      ],
                    ),
                  ),
                  const Divider(height: 1),
                  Expanded(
                    child: api == null
                        ? _Notice(
                            title: 'Private beta access is required',
                            message:
                                'Open your invitation with the email address you used to join.',
                            action: 'Check access again',
                            onPressed: _open,
                          )
                        : expires == null
                        ? const Center(child: CircularProgressIndicator())
                        : _Discovery(
                            key: ObjectKey(api),
                            api: api,
                            onDenied: () => _close(api),
                          ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
