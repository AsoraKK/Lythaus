//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'admin_reports_reviewed_request.g.dart';

/// AdminReportsReviewedRequest
///
/// Properties:
/// * [through] - Preserve the exact reportedThrough value with six fractional digits in UTC.
/// * [decisionId]
@BuiltValue()
abstract class AdminReportsReviewedRequest implements Built<AdminReportsReviewedRequest, AdminReportsReviewedRequestBuilder> {
  /// Preserve the exact reportedThrough value with six fractional digits in UTC.
  @BuiltValueField(wireName: r'through')
  DateTime get through;

  @BuiltValueField(wireName: r'decisionId')
  String get decisionId;

  AdminReportsReviewedRequest._();

  factory AdminReportsReviewedRequest([void updates(AdminReportsReviewedRequestBuilder b)]) = _$AdminReportsReviewedRequest;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(AdminReportsReviewedRequestBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<AdminReportsReviewedRequest> get serializer => _$AdminReportsReviewedRequestSerializer();
}

class _$AdminReportsReviewedRequestSerializer implements PrimitiveSerializer<AdminReportsReviewedRequest> {
  @override
  final Iterable<Type> types = const [AdminReportsReviewedRequest, _$AdminReportsReviewedRequest];

  @override
  final String wireName = r'AdminReportsReviewedRequest';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    AdminReportsReviewedRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'through';
    yield serializers.serialize(
      object.through,
      specifiedType: const FullType(DateTime),
    );
    yield r'decisionId';
    yield serializers.serialize(
      object.decisionId,
      specifiedType: const FullType(String),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    AdminReportsReviewedRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required AdminReportsReviewedRequestBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'through':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(DateTime),
          ) as DateTime;
          result.through = valueDes;
          break;
        case r'decisionId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.decisionId = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  AdminReportsReviewedRequest deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = AdminReportsReviewedRequestBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}
