//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'admin_reports_reviewed200_response.g.dart';

/// AdminReportsReviewed200Response
///
/// Properties:
/// * [reviewed]
@BuiltValue()
abstract class AdminReportsReviewed200Response implements Built<AdminReportsReviewed200Response, AdminReportsReviewed200ResponseBuilder> {
  @BuiltValueField(wireName: r'reviewed')
  bool get reviewed;

  AdminReportsReviewed200Response._();

  factory AdminReportsReviewed200Response([void updates(AdminReportsReviewed200ResponseBuilder b)]) = _$AdminReportsReviewed200Response;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(AdminReportsReviewed200ResponseBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<AdminReportsReviewed200Response> get serializer => _$AdminReportsReviewed200ResponseSerializer();
}

class _$AdminReportsReviewed200ResponseSerializer implements PrimitiveSerializer<AdminReportsReviewed200Response> {
  @override
  final Iterable<Type> types = const [AdminReportsReviewed200Response, _$AdminReportsReviewed200Response];

  @override
  final String wireName = r'AdminReportsReviewed200Response';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    AdminReportsReviewed200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'reviewed';
    yield serializers.serialize(
      object.reviewed,
      specifiedType: const FullType(bool),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    AdminReportsReviewed200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required AdminReportsReviewed200ResponseBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'reviewed':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.reviewed = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  AdminReportsReviewed200Response deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = AdminReportsReviewed200ResponseBuilder();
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
