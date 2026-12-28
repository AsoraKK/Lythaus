import 'package:dio/dio.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/features/authenticity/beta_api.dart';
import 'package:lythaus/features/authenticity/beta_screen.dart';
import 'package:lythaus/features/feed/application/content_mutation.dart';
import 'package:lythaus/features/feed/application/content_recovery_storage.dart';
import '../../helpers/content_recovery.dart';

class _Api extends BetaApi {
  _Api() : super(Dio(), () async => 'test');
  final calls = <String>[];
  String status = 'complete';
  String detectorExecution = 'completed';
  bool empty = false,
      unavailable = false,
      failAction = false,
      failDetail = false,
      failUpload = false;
  Uint8List? uploaded;
  Completer<String>? pendingUpload;
  Completer<void>? pendingFeedback;
  Uint8List? preview;
  final reviews = <Map<String, dynamic>>[];
  @override
  Future<String> upload(
    Uint8List bytes,
    String mime,
    void Function(int, int) progress,
  ) async {
    uploaded = bytes;
    calls.add('UPLOAD $mime');
    progress(bytes.length, bytes.length);
    if (pendingUpload != null) await pendingUpload!.future;
    if (failUpload) throw StateError('synthetic upload failure');
    empty = false;
    status = 'queued';
    return 'fixture-case';
  }

  @override
  Future<Uint8List?> image(String caseId) async => preview;
  Map<String, dynamic> get item => {
    'caseId': 'fixture-case',
    'status': status,
    'createdAt': '2026-09-27',
    'reviewState': 'none',
    'finding': 'NO_POSITIVE_SAFE_EVIDENCE',
    'explanation':
        'No positive SAFE evidence was detected. This does not establish human authorship.',
    'advisoryStatus': 'not_requested',
    'detectorExecution': detectorExecution,
    'limitations': ['Private experimental analysis.'],
    'versions': {'analysis': betaConsentVersion},
    'reviews': reviews,
  };
  @override
  Future<Map<String, dynamic>> request(
    String suffix, {
    String method = 'GET',
    Map<String, dynamic>? data,
  }) async {
    calls.add('$method $suffix');
    if (suffix.endsWith('/feedback')) await pendingFeedback?.future;
    if (unavailable ||
        (failAction && method != 'GET') ||
        (failDetail && suffix.isNotEmpty)) {
      throw StateError('protocol fixture offline');
    }
    if (method == 'DELETE') empty = true;
    if (suffix.endsWith('/cancel')) status = 'cancelled';
    if (suffix.endsWith('/finalise')) status = 'queued';
    return suffix.isEmpty
        ? {
            'items': empty ? <Map<String, dynamic>>[] : [item],
          }
        : item;
  }
}

Future<ProviderContainer> _openScreen(
  WidgetTester tester,
  _Api api, {
  Future<XFile?> Function()? picker,
}) async {
  tester.view.physicalSize = const Size(1280, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final container = ProviderContainer(
    overrides: [
      betaApiProvider.overrideWithValue(api),
      contentRecoveryStorageProvider.overrideWithValue(
        MemoryContentRecoveryStorage(),
      ),
      if (picker != null) betaImagePickerProvider.overrideWithValue(picker),
    ],
  );
  addTearDown(container.dispose);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: const MaterialApp(home: AuthenticityBetaScreen()),
    ),
  );
  await tester.pumpAndSettle();
  return container;
}

Future<void> _tapVisible(WidgetTester tester, String text) async {
  await tester.ensureVisible(find.text(text));
  await tester.tap(find.text(text));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'oversized image is rejected before uploading valid-looking bytes',
    (tester) async {
      final api = _Api()..empty = true;
      await _openScreen(
        tester,
        api,
        picker: () async => XFile.fromData(
          Uint8List.fromList([255, 216, 255, 217]),
          name: 'too-large.jpg',
          length: 10 * 1024 * 1024 + 1,
        ),
      );
      await tester.tap(find.byType(CheckboxListTile));
      await tester.pumpAndSettle();
      await _tapVisible(tester, 'Select and upload image');
      expect(find.textContaining('Upload could not finish.'), findsOneWidget);
      expect(api.uploaded, isNull);
      expect(find.byType(LinearProgressIndicator), findsNothing);
    },
  );

  testWidgets(
    'polling stops on completion and shows private image with versioned review',
    (tester) async {
      final api = _Api()..status = 'queued';
      await _openScreen(tester, api);
      await _tapVisible(tester, 'queued');
      expect(find.byType(Image), findsNothing);
      api
        ..status = 'complete'
        ..detectorExecution = 'no_usable_output'
        ..preview = base64Decode(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        )
        ..reviews.add({
          'policyVersion': 'v2',
          'message': 'Further evidence requested.',
        });
      await tester.pump(const Duration(seconds: 10));
      await tester.pumpAndSettle();
      expect(find.text('SAFE-A did not return usable output.'), findsOneWidget);
      expect(
        find.bySemanticsLabel('Private display copy of your submitted image'),
        findsOneWidget,
      );
      expect(
        find.text('Review (v2): Further evidence requested.'),
        findsOneWidget,
      );
      final calls = List<String>.of(api.calls);
      expect(calls.every((call) => call.startsWith('GET')), isTrue);
      await tester.pump(const Duration(seconds: 20));
      expect(api.calls, calls);
    },
  );

  testWidgets(
    'feedback failure after leaving the beta releases its reload block',
    (tester) async {
      final api = _Api()..pendingFeedback = Completer<void>();
      final container = await _openScreen(tester, api);
      final registry = container.read(contentMutationRegistryProvider);
      await registry.ready;
      await _tapVisible(tester, 'complete');
      await tester.ensureVisible(find.text('Send feedback'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Send feedback'));
      await tester.pump();
      expect(api.calls.last, 'POST /fixture-case/feedback');
      await tester.pumpWidget(const SizedBox.shrink());
      expect(registry.canSafelyReload, isFalse);
      api.pendingFeedback!.completeError(StateError('offline'));
      await tester.pump();
      expect(registry.canSafelyReload, isTrue);
    },
  );

  testWidgets(
    'consent gates byte-preserving upload and exposes progress before returning to queued case',
    (tester) async {
      final api = _Api()
        ..empty = true
        ..pendingUpload = Completer<String>();
      final bytes = Uint8List.fromList([137, 80, 78, 71, 13, 10, 26, 10, 42]);
      var selections = 0;
      await _openScreen(
        tester,
        api,
        picker: () async {
          selections++;
          return XFile.fromData(bytes, name: 'authorized.png');
        },
      );
      expect(
        tester
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'Select and upload image'),
            )
            .onPressed,
        isNull,
      );
      expect(selections, 0);
      await tester.tap(find.byType(CheckboxListTile));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Select and upload image'));
      await tester.pump();
      await tester.pump();
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      expect(api.uploaded, bytes);
      api.pendingUpload!.complete('fixture-case');
      await tester.pumpAndSettle();
      expect(find.text('queued'), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      expect(api.calls.where((call) => call.startsWith('UPLOAD')).length, 1);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets('failed upload after unmount releases its reload block', (
    tester,
  ) async {
    final api = _Api()
      ..pendingUpload = Completer<String>()
      ..failUpload = true;
    final bytes = Uint8List.fromList([137, 80, 78, 71, 13, 10, 26, 10, 42]);
    final container = await _openScreen(
      tester,
      api,
      picker: () async => XFile.fromData(bytes, name: 'authorized.png'),
    );
    final registry = container.read(contentMutationRegistryProvider);
    await registry.ready;

    await tester.tap(find.byType(CheckboxListTile));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Select and upload image'));
    await tester.pump();
    expect(registry.canSafelyReload, isFalse);

    await tester.pumpWidget(const SizedBox.shrink());
    expect(registry.canSafelyReload, isFalse);
    api.pendingUpload!.complete('fixture-case');
    await tester.pump();
    await tester.pump();
    expect(registry.canSafelyReload, isTrue);
  });
  testWidgets('cancelled picker and unsupported bytes never submit a case', (
    tester,
  ) async {
    final api = _Api()..empty = true;
    XFile? selection;
    await _openScreen(tester, api, picker: () async => selection);
    await tester.tap(find.byType(CheckboxListTile));
    await tester.pumpAndSettle();
    await _tapVisible(tester, 'Select and upload image');
    expect(api.uploaded, isNull);
    selection = XFile.fromData(
      Uint8List.fromList([1, 2, 3]),
      name: 'forged.png',
    );
    await _tapVisible(tester, 'Select and upload image');
    expect(find.textContaining('Upload could not finish.'), findsOneWidget);
    expect(api.calls.where((call) => call.startsWith('UPLOAD')), isEmpty);
  });
  testWidgets(
    'reconnect and foreground polling retrieve persisted cases without new inference',
    (tester) async {
      final api = _Api()..status = 'analyzing';
      await _openScreen(tester, api);
      await _tapVisible(tester, 'analyzing');
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      final pausedCalls = api.calls.length;
      await tester.pump(const Duration(seconds: 30));
      expect(api.calls.length, pausedCalls);
      api.status = 'complete';
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(find.text('complete'), findsOneWidget);
      expect(api.calls.every((call) => call.startsWith('GET')), true);
      await tester.pumpWidget(const SizedBox());
      await _openScreen(tester, api);
      expect(find.text('complete'), findsOneWidget);
    },
  );
  testWidgets(
    'failed list/detail/action recover without creating an analysis',
    (tester) async {
      final api = _Api()..unavailable = true;
      await _openScreen(tester, api);
      expect(
        find.textContaining('private beta is unavailable'),
        findsOneWidget,
      );
      api.unavailable = false;
      await tester.tap(find.byTooltip('Refresh cases'));
      await tester.pumpAndSettle();
      api.failDetail = true;
      await _tapVisible(tester, 'complete');
      expect(find.textContaining('case could not be opened'), findsOneWidget);
      api.failDetail = false;
      await _tapVisible(tester, 'complete');
      api.failAction = true;
      await _tapVisible(tester, 'Send feedback');
      expect(find.textContaining('action could not finish'), findsOneWidget);
      api.failAction = false;
      await tester.enterText(
        find.byType(TextField),
        'My processing history is unknown.',
      );
      await _tapVisible(tester, 'Send feedback');
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        isEmpty,
      );
      expect(
        api.calls.where((call) => call == 'POST /fixture-case/feedback').length,
        2,
      );
    },
  );
  testWidgets(
    'unfinished uploads can finalise, cancel and delete their persisted case',
    (tester) async {
      final api = _Api()..status = 'uploading';
      await _openScreen(tester, api);
      await _tapVisible(tester, 'uploading');
      await _tapVisible(tester, 'Finish uploaded case');
      expect(api.calls, contains('POST /fixture-case/finalise'));
      await _tapVisible(tester, 'Cancel analysis');
      expect(find.text('cancelled'), findsOneWidget);
      await _tapVisible(tester, 'Delete case');
      expect(find.text('No private cases yet.'), findsOneWidget);
      expect(api.calls, contains('DELETE /fixture-case'));
    },
  );
  testWidgets('reward preview is local and resets without service mutations', (
    tester,
  ) async {
    final api = _Api()..empty = true;
    await _openScreen(tester, api);
    await _tapVisible(tester, 'Rewards and reputation sandbox');
    final before = List<String>.of(api.calls);
    await _tapVisible(tester, 'Simulate reward');
    expect(find.textContaining('Simulated balance: 5.'), findsOneWidget);
    await _tapVisible(tester, 'Reset preview');
    expect(find.textContaining('Simulated balance: 0.'), findsOneWidget);
    expect(api.calls, before);
  });
  for (final size in [const Size(390, 844), const Size(1280, 900)]) {
    testWidgets('private results and feedback remain usable at $size', (
      tester,
    ) async {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final api = _Api();
      await tester.pumpWidget(
        ProviderScope(
          overrides: [betaApiProvider.overrideWithValue(api)],
          child: const MaterialApp(home: AuthenticityBetaScreen()),
        ),
      );
      await tester.pumpAndSettle();
      final tile = find.text('complete');
      await tester.scrollUntilVisible(
        tile,
        300,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      await Scrollable.ensureVisible(tester.element(tile), alignment: 0.5);
      await tester.pumpAndSettle();
      expect(tile.hitTestable(), findsOneWidget);
      await tester.tap(tile);
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.textContaining('does not establish human authorship'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(
        find.textContaining('does not establish human authorship'),
        findsOneWidget,
      );
      await tester.scrollUntilVisible(
        find.byType(TextField),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.enterText(
        find.byType(TextField),
        'Please review the evidence.',
      );
      await tester.scrollUntilVisible(
        find.text('Request review'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.tap(find.text('Request review'));
      await tester.pumpAndSettle();
      expect(api.calls, contains('POST /fixture-case/review'));
      expect(api.calls.where((call) => call.startsWith('POST')).length, 1);
      expect(tester.takeException(), isNull);
    });
  }
}
