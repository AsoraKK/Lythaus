//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'apply_for_company201_response_account.g.dart';

/// ApplyForCompany201ResponseAccount
///
/// Properties:
/// * [name]
/// * [domain]
/// * [status]
@BuiltValue()
abstract class ApplyForCompany201ResponseAccount implements Built<ApplyForCompany201ResponseAccount, ApplyForCompany201ResponseAccountBuilder> {
  @BuiltValueField(wireName: r'name')
  String get name;

  @BuiltValueField(wireName: r'domain')
  String get domain;

  @BuiltValueField(wireName: r'status')
  ApplyForCompany201ResponseAccountStatusEnum get status;
  // enum statusEnum {  pending,  };

  ApplyForCompany201ResponseAccount._();

  factory ApplyForCompany201ResponseAccount([void updates(ApplyForCompany201ResponseAccountBuilder b)]) = _$ApplyForCompany201ResponseAccount;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ApplyForCompany201ResponseAccountBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ApplyForCompany201ResponseAccount> get serializer => _$ApplyForCompany201ResponseAccountSerializer();
}

class _$ApplyForCompany201ResponseAccountSerializer implements PrimitiveSerializer<ApplyForCompany201ResponseAccount> {
  @override
  final Iterable<Type> types = const [ApplyForCompany201ResponseAccount, _$ApplyForCompany201ResponseAccount];

  @override
  final String wireName = r'ApplyForCompany201ResponseAccount';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ApplyForCompany201ResponseAccount object, {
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
    yield r'status';
    yield serializers.serialize(
      object.status,
      specifiedType: const FullType(ApplyForCompany201ResponseAccountStatusEnum),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ApplyForCompany201ResponseAccount object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ApplyForCompany201ResponseAccountBuilder result,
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
        case r'status':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(ApplyForCompany201ResponseAccountStatusEnum),
          ) as ApplyForCompany201ResponseAccountStatusEnum;
          result.status = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ApplyForCompany201ResponseAccount deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ApplyForCompany201ResponseAccountBuilder();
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

class ApplyForCompany201ResponseAccountStatusEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'pending')
  static const ApplyForCompany201ResponseAccountStatusEnum pending = _$applyForCompany201ResponseAccountStatusEnum_pending;

  static Serializer<ApplyForCompany201ResponseAccountStatusEnum> get serializer => _$applyForCompany201ResponseAccountStatusEnumSerializer;

  const ApplyForCompany201ResponseAccountStatusEnum._(String name): super(name);

  static BuiltSet<ApplyForCompany201ResponseAccountStatusEnum> get values => _$applyForCompany201ResponseAccountStatusEnumValues;
  static ApplyForCompany201ResponseAccountStatusEnum valueOf(String name) => _$applyForCompany201ResponseAccountStatusEnumValueOf(name);
}
