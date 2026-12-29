part of 'reader.dart';

class _ReaderApi {
  _ReaderApi(this.client);
  static const origin = 'https://app.lythaus.co';
  final http.Client client;

  Future<Map<String, dynamic>> _get(Uri uri) async {
    // BrowserClient sends same-origin cookies. Never follow Access redirects
    // or treat a returned login page as a valid response.
    final request = http.Request('GET', uri)
      ..followRedirects = false
      ..headers.addAll({
        'Accept': 'application/json',
        'Cache-Control': 'no-store',
      });
    final response = await client
        .send(request)
        .then(http.Response.fromStream)
        .timeout(const Duration(seconds: 8));
    if (response.statusCode != 200 ||
        response.headers['content-type']?.split(';').first.trim() !=
            'application/json') {
      throw const FormatException('Reader unavailable');
    }
    final body = jsonDecode(utf8.decode(response.bodyBytes));
    if (body is! Map<String, dynamic>) {
      throw const FormatException('Invalid response');
    }
    return body;
  }

  Future<DateTime> session() async {
    final body = await _get(Uri.parse('$origin/api/beta/session'));
    final expiry = body['expiresAt'];
    if (body['active'] != true || expiry is! String) {
      throw const FormatException('Inactive session');
    }
    final expires = DateTime.parse(expiry);
    if (!expires.isUtc) {
      throw const FormatException('Invalid expiry');
    }
    return expires;
  }

  Future<({List<_Story> stories, String? next})> discover(
    String? cursor,
  ) async {
    final body = await _get(
      Uri.parse(
        '$origin/api/feed/discover',
      ).replace(queryParameters: {'limit': '25', 'cursor': ?cursor}),
    );
    final items = body['items'];
    final next = body['nextCursor'];
    if (items is! List ||
        items.length > 25 ||
        (next != null && (next is! String || next.isEmpty || next == cursor))) {
      throw const FormatException('Invalid Discovery page');
    }
    return (
      stories: items.map(_Story.fromJson).toList(),
      next: next as String?,
    );
  }
}

class _Story {
  const _Story(
    this.id,
    this.body,
    this.author,
    this.date,
    this.label,
    this.topic,
  );

  factory _Story.fromJson(Object? item) {
    if (item
        case {
          'id': final String id,
          'body': final String body,
          'publishedAt': final String publishedAt,
          'publicLabel': final String label,
        }
        when id.isNotEmpty &&
            body.trim().isNotEmpty &&
            (label == 'Human-authored' || label == 'AI-assisted')) {
      String? text(Object? value) =>
          value is String && value.trim().isNotEmpty ? value.trim() : null;
      final name = text(item['authorDisplayName']);
      final handle = text(item['authorHandle']);
      return _Story(
        id,
        body,
        name ??
            (handle == null
                ? null
                : '@${handle.replaceFirst(RegExp(r"^@"), "")}'),
        DateTime.parse(publishedAt).toLocal(),
        label,
        text(item['topic']),
      );
    }
    throw const FormatException('Invalid Discovery story');
  }

  final String id;
  final String body;
  final String? author;
  final DateTime date;
  final String label;
  final String? topic;
}
