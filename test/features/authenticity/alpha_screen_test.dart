import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/features/authenticity/alpha_api.dart';
import 'package:lythaus/features/authenticity/alpha_screen.dart';
import 'package:lythaus/features/feed/application/content_mutation.dart';
import 'package:lythaus/features/feed/application/content_recovery_storage.dart';
import '../../helpers/content_recovery.dart';

class _Api extends PrivateAlphaApi {
  _Api() : super(Dio(), () async => 'test-token');

  final calls = <String>[];
  bool empty = false;
  bool fail = false;
  bool failTextSubmit = false;
  Completer<void>? pendingTextSubmit;
  Completer<void>? pendingFeedback;
  (String?, bool, bool)? imageOptions;
  String status = 'complete';
  String adviserStatus = 'not_requested';
  String contentKind = 'image';
  bool hasImage = true;
  final imageBytes = Uint8List.fromList(
    base64Decode(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    ),
  );

  Map<String, dynamic> get item => {
    'caseId': 'alpha-case',
    'contentKind': contentKind,
    'status': status,
    'finding': 'INCONCLUSIVE',
    'interpretation': 'inconclusive',
    'explanation': 'Processing completed; authorship remains unavailable.',
    'adviserStatus': adviserStatus,
    'reviewState': 'none',
    'hasImage': hasImage,
    'observer': {
      'observations': [
        {
          'category': 'scene',
          'status': 'available',
          'observation': 'A bounded visual observation.',
        },
      ],
    },
    'execution': {
      'safety_image': {
        'execution': 'completed',
        'interpretation': 'available',
        'reason': null,
      },
      'safe': {
        'execution': 'completed',
        'interpretation': 'inconclusive',
        'reason': 'history_unknown',
      },
      'observer': {
        'execution': 'completed',
        'interpretation': 'available',
        'reason': null,
      },
      'adviser': {
        'execution': adviserStatus == 'not_requested' ? 'skipped' : 'completed',
        'interpretation': adviserStatus == 'complete'
            ? 'available'
            : 'not_requested',
        'reason': adviserStatus == 'not_requested'
            ? 'explanation_not_requested'
            : null,
      },
    },
    'limitations': [
      'This private alpha does not establish human authorship.',
      'JPEG and unknown processing history may make SAFE interpretation inconclusive.',
    ],
  };

  @override
  Future<Map<String, dynamic>> request(
    String suffix, {
    String method = 'GET',
    Map<String, dynamic>? data,
  }) async {
    calls.add('$method $suffix');
    if (suffix.endsWith('/feedback')) await pendingFeedback?.future;
    if (fail) throw StateError('fixture unavailable');
    if (method == 'DELETE') {
      empty = true;
    } else if (suffix.endsWith('/advice')) {
      adviserStatus = 'complete';
    }
    if (suffix.isEmpty) {
      return {
        'items': empty ? <Map<String, dynamic>>[] : [item],
      };
    }
    return item;
  }

  @override
  Future<String> submitText({
    required String text,
    required bool observerRequested,
    required bool explanationRequested,
  }) async {
    calls.add('POST text');
    if (pendingTextSubmit != null) await pendingTextSubmit!.future;
    if (failTextSubmit) throw StateError('synthetic text submission failure');
    empty = false;
    status = 'queued';
    contentKind = 'text';
    hasImage = false;
    return 'alpha-case';
  }

  @override
  Future<String> uploadImage({
    required Uint8List bytes,
    required String mime,
    required String? text,
    required bool observerRequested,
    required bool explanationRequested,
    required void Function(int, int) progress,
  }) async {
    calls.add('UPLOAD $mime');
    imageOptions = (text, observerRequested, explanationRequested);
    progress(bytes.length, bytes.length);
    empty = false;
    status = 'queued';
    contentKind = 'image';
    hasImage = true;
    return 'alpha-case';
  }

  @override
  Future<Uint8List?> image(String caseId) async {
    calls.add('GET image');
    return imageBytes;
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
      privateAlphaApiProvider.overrideWithValue(api),
      contentRecoveryStorageProvider.overrideWithValue(
        MemoryContentRecoveryStorage(),
      ),
      if (picker != null)
        privateAlphaImagePickerProvider.overrideWithValue(picker),
    ],
  );
  addTearDown(container.dispose);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: const MaterialApp(home: AuthenticityPrivateAlphaScreen()),
    ),
  );
  await tester.pumpAndSettle();
  return container;
}

Future<void> _tapVisible(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  expect(finder.hitTestable(), findsOneWidget);
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'mixed submission validates caption and bytes before sending selected options',
    (tester) async {
      final api = _Api()..empty = true;
      var picks = 0;
      await _openScreen(
        tester,
        api,
        picker: () async {
          final bytes = ++picks == 1 ? [1, 2, 3] : [255, 216, 255, 217];
          return XFile.fromData(Uint8List.fromList(bytes), name: 'fixture.png');
        },
      );
      final submit = find.widgetWithText(FilledButton, 'Select and submit');
      await _tapVisible(tester, find.byType(CheckboxListTile));
      await _tapVisible(tester, submit);
      expect(
        find.text('Add text before submitting this case.'),
        findsOneWidget,
      );
      expect(picks, 0);
      await tester.enterText(find.byType(TextField).first, '  Field notes  ');
      await _tapVisible(tester, find.byType(SwitchListTile).first);
      await _tapVisible(tester, find.byType(SwitchListTile).last);
      await _tapVisible(tester, submit);
      expect(find.textContaining('could not be submitted'), findsOneWidget);
      expect(api.imageOptions, isNull);
      expect(find.text('  Field notes  '), findsOneWidget);
      await _tapVisible(tester, submit);
      expect(api.calls.where((call) => call.startsWith('UPLOAD')), [
        'UPLOAD image/jpeg',
      ]);
      expect(api.imageOptions, ('Field notes', false, true));
      expect(find.textContaining('image: queued'), findsOneWidget);
      api.status = 'complete';
      await tester.pump(const Duration(seconds: 8));
      await tester.pumpAndSettle();
      expect(find.text('image: complete'), findsOneWidget);
      final calls = List<String>.of(api.calls);
      await tester.pump(const Duration(seconds: 16));
      expect(api.calls, calls);
    },
  );

  testWidgets(
    'failed detail can reopen and interrupted feedback releases the reload block',
    (tester) async {
      final api = _Api()..pendingFeedback = Completer<void>();
      final container = await _openScreen(tester, api);
      final registry = container.read(contentMutationRegistryProvider);
      await registry.ready;
      api.fail = true;
      await _tapVisible(tester, find.textContaining('image: complete'));
      expect(find.text('The alpha case could not be opened.'), findsOneWidget);
      expect(api.calls, isNot(contains('GET image')));
      api.fail = false;
      await _tapVisible(tester, find.textContaining('image: complete'));
      final feedback = find.widgetWithText(TextButton, 'Send feedback');
      await tester.ensureVisible(feedback);
      await tester.pumpAndSettle();
      await tester.tap(feedback);
      await tester.pump();
      expect(api.calls.last, 'POST /alpha-case/feedback');
      await tester.pumpWidget(const SizedBox.shrink());
      expect(registry.canSafelyReload, isFalse);
      api.pendingFeedback!.completeError(StateError('offline'));
      await tester.pump();
      expect(registry.canSafelyReload, isTrue);
    },
  );

  testWidgets('text alpha submits, explains bounded evidence, and deletes', (
    tester,
  ) async {
    final api = _Api()..empty = true;
    await _openScreen(tester, api);

    expect(find.text('No private alpha cases yet.'), findsOneWidget);
    expect(
      find.textContaining('text authorship is unavailable'),
      findsOneWidget,
    );
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );

    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Text only').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, 'A private caption.');
    await tester.tap(find.byType(CheckboxListTile));
    await tester.pumpAndSettle();
    await _tapVisible(tester, find.widgetWithText(FilledButton, 'Submit text'));

    expect(api.calls, contains('POST text'));
    expect(find.textContaining('text: queued'), findsOneWidget);
    await _tapVisible(tester, find.textContaining('text: queued'));
    expect(find.text('Result and component execution'), findsOneWidget);
    expect(find.textContaining('Processing completed'), findsOneWidget);

    await tester.enterText(find.byType(TextField).last, 'Please review.');
    await _tapVisible(tester, find.widgetWithText(TextButton, 'Send feedback'));
    await _tapVisible(
      tester,
      find.widgetWithText(TextButton, 'Request review'),
    );
    await _tapVisible(
      tester,
      find.widgetWithText(TextButton, 'Request explanation'),
    );
    expect(api.calls, contains('POST /alpha-case/advice'));
    expect(
      find.widgetWithText(TextButton, 'Request explanation'),
      findsNothing,
    );

    await _tapVisible(tester, find.widgetWithText(TextButton, 'Delete case'));
    expect(find.text('No private alpha cases yet.'), findsOneWidget);
  });

  testWidgets(
    'failed text submission after unmount releases its reload block',
    (tester) async {
      final api = _Api()
        ..empty = true
        ..failTextSubmit = true
        ..pendingTextSubmit = Completer<void>();
      final container = await _openScreen(tester, api);
      final registry = container.read(contentMutationRegistryProvider);
      await registry.ready;

      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Text only').last);
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byType(TextField).first,
        'Private alpha text',
      );
      await tester.tap(find.byType(CheckboxListTile));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Submit text'));
      await tester.pump();
      expect(registry.canSafelyReload, isFalse);

      await tester.pumpWidget(const SizedBox.shrink());
      expect(registry.canSafelyReload, isFalse);
      api.pendingTextSubmit!.complete();
      await tester.pump();
      await tester.pump();
      expect(registry.canSafelyReload, isTrue);
    },
  );

  testWidgets(
    'image alpha preserves upload progress and renders observations',
    (tester) async {
      final api = _Api()..empty = true;
      final bytes = api.imageBytes;
      await _openScreen(
        tester,
        api,
        picker: () async => XFile.fromData(bytes, name: 'authorized.png'),
      );

      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Image only').last);
      await tester.pumpAndSettle();
      await tester.tap(find.byType(CheckboxListTile));
      await tester.pumpAndSettle();
      await _tapVisible(
        tester,
        find.widgetWithText(FilledButton, 'Select and submit'),
      );
      expect(api.calls, contains('UPLOAD image/png'));
      expect(find.textContaining('image: queued'), findsOneWidget);
      await _tapVisible(tester, find.textContaining('image: queued'));

      expect(find.text('Moondream observations'), findsOneWidget);
      expect(
        find.text('scene: available — A bounded visual observation.'),
        findsOneWidget,
      );
      expect(find.bySemanticsLabel('Private alpha image'), findsOneWidget);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(api.calls, contains('GET /alpha-case'));
    },
  );

  testWidgets(
    'alpha reports unavailable and action failures without crashing',
    (tester) async {
      final api = _Api()..fail = true;
      await _openScreen(tester, api);
      expect(
        find.textContaining('Private alpha is unavailable'),
        findsOneWidget,
      );

      api.fail = false;
      await _tapVisible(tester, find.byTooltip('Refresh cases'));
      await _tapVisible(tester, find.textContaining('image: complete'));
      api.fail = true;
      await _tapVisible(
        tester,
        find.widgetWithText(TextButton, 'Send feedback'),
      );
      expect(find.text('That case action could not finish.'), findsOneWidget);
    },
  );
}
