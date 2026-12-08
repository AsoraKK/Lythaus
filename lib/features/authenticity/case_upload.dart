// ignore_for_file: public_member_api_docs

import 'dart:typed_data';

import 'package:dio/dio.dart';

final _casePath = RegExp(
  r'^/api/authenticity/(?:alpha/)?cases/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
);

Future<void> putCaseImage({
  required Uri target,
  required Uri api,
  required String casePath,
  required Future<String?> Function() token,
  required Dio Function() uploadClient,
  required Uint8List bytes,
  required String mime,
  required void Function(int, int) progress,
}) async {
  final managed =
      target.scheme == 'https' &&
      target.userInfo.isEmpty &&
      target.origin == api.origin &&
      _casePath.hasMatch(casePath) &&
      target.path == '$casePath/bytes' &&
      !target.hasQuery &&
      !target.hasFragment;
  final signed =
      target.scheme == 'https' &&
      target.userInfo.isEmpty &&
      target.host.endsWith('.r2.cloudflarestorage.com');
  if (!managed && !signed) throw StateError('Upload destination unavailable.');
  final headers = <String, Object>{'Content-Length': bytes.length};
  if (managed) {
    final credential = await token();
    if (credential == null) throw StateError('Sign in to upload this image.');
    headers['Authorization'] = 'Bearer $credential';
  }
  final dio = uploadClient();
  try {
    await dio.put<void>(
      target.toString(),
      data: Stream<List<int>>.value(bytes),
      options: Options(
        contentType: mime,
        followRedirects: false,
        maxRedirects: 0,
        headers: headers,
      ),
      onSendProgress: progress,
    );
  } finally {
    dio.close();
  }
}
