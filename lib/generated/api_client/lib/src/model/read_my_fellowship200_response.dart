//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:lythaus_api_client/src/model/read_my_fellowship200_response_statements_inner.dart';
import 'package:built_collection/built_collection.dart';
import 'package:built_value/json_object.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'read_my_fellowship200_response.g.dart';

/// ReadMyFellowship200Response
///
/// Properties:
/// * [specialties]
/// * [membership]
/// * [application]
/// * [assignments]
/// * [reports]
/// * [statements]
@BuiltValue()
abstract class ReadMyFellowship200Response implements Built<ReadMyFellowship200Response, ReadMyFellowship200ResponseBuilder> {
  @BuiltValueField(wireName: r'specialties')
  BuiltList<String> get specialties;

  @BuiltValueField(wireName: r'membership')
  JsonObject? get membership;

  @BuiltValueField(wireName: r'application')
  JsonObject? get application;

  @BuiltValueField(wireName: r'assignments')
  BuiltList<JsonObject> get assignments;

  @BuiltValueField(wireName: r'reports')
  BuiltList<JsonObject> get reports;

  @BuiltValueField(wireName: r'statements')
  BuiltList<ReadMyFellowship200ResponseStatementsInner>? get statements;

  ReadMyFellowship200Response._();

  factory ReadMyFellowship200Response([void updates(ReadMyFellowship200ResponseBuilder b)]) = _$ReadMyFellowship200Response;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ReadMyFellowship200ResponseBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ReadMyFellowship200Response> get serializer => _$ReadMyFellowship200ResponseSerializer();
}

class _$ReadMyFellowship200ResponseSerializer implements PrimitiveSerializer<ReadMyFellowship200Response> {
  @override
  final Iterable<Type> types = const [ReadMyFellowship200Response, _$ReadMyFellowship200Response];

  @override
  final String wireName = r'ReadMyFellowship200Response';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ReadMyFellowship200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'specialties';
    yield serializers.serialize(
      object.specialties,
      specifiedType: const FullType(BuiltList, [FullType(String)]),
    );
    yield r'membership';
    yield object.membership == null ? null : serializers.serialize(
      object.membership,
      specifiedType: const FullType.nullable(JsonObject),
    );
    yield r'application';
    yield object.application == null ? null : serializers.serialize(
      object.application,
      specifiedType: const FullType.nullable(JsonObject),
    );
    yield r'assignments';
    yield serializers.serialize(
      object.assignments,
      specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
    );
    yield r'reports';
    yield serializers.serialize(
      object.reports,
      specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
    );
    if (object.statements != null) {
      yield r'statements';
      yield serializers.serialize(
        object.statements,
        specifiedType: const FullType(BuiltList, [FullType(ReadMyFellowship200ResponseStatementsInner)]),
      );
    }
  }

  @override
  Object serialize(
    Serializers serializers,
    ReadMyFellowship200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ReadMyFellowship200ResponseBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'specialties':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(String)]),
          ) as BuiltList<String>;
          result.specialties.replace(valueDes);
          break;
        case r'membership':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType.nullable(JsonObject),
          ) as JsonObject?;
          if (valueDes == null) continue;
          result.membership = valueDes;
          break;
        case r'application':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType.nullable(JsonObject),
          ) as JsonObject?;
          if (valueDes == null) continue;
          result.application = valueDes;
          break;
        case r'assignments':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
          ) as BuiltList<JsonObject>;
          result.assignments.replace(valueDes);
          break;
        case r'reports':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
          ) as BuiltList<JsonObject>;
          result.reports.replace(valueDes);
          break;
        case r'statements':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(ReadMyFellowship200ResponseStatementsInner)]),
          ) as BuiltList<ReadMyFellowship200ResponseStatementsInner>;
          result.statements.replace(valueDes);
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ReadMyFellowship200Response deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ReadMyFellowship200ResponseBuilder();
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
