//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'company_application.g.dart';

/// CompanyApplication
///
/// Properties:
/// * [name]
/// * [domain]
@BuiltValue()
abstract class CompanyApplication implements Built<CompanyApplication, CompanyApplicationBuilder> {
  @BuiltValueField(wireName: r'name')
  String get name;

  @BuiltValueField(wireName: r'domain')
  String get domain;

  CompanyApplication._();

  factory CompanyApplication([void updates(CompanyApplicationBuilder b)]) = _$CompanyApplication;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(CompanyApplicationBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<CompanyApplication> get serializer => _$CompanyApplicationSerializer();
}

class _$CompanyApplicationSerializer implements PrimitiveSerializer<CompanyApplication> {
  @override
  final Iterable<Type> types = const [CompanyApplication, _$CompanyApplication];

  @override
  final String wireName = r'CompanyApplication';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    CompanyApplication object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'name';
    yield serializers.serialize(
      object.name,
      specifiedType: const FullType(String),
    );
    yield r'domain';
    yield serializers.serialize(
      object.domain,
      specifiedType: const FullType(String),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    CompanyApplication object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required CompanyApplicationBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'name':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.name = valueDes;
          break;
        case r'domain':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.domain = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  CompanyApplication deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = CompanyApplicationBuilder();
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
