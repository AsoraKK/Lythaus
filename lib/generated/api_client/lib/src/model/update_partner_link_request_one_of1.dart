//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'update_partner_link_request_one_of1.g.dart';

/// UpdatePartnerLinkRequestOneOf1
///
/// Properties:
/// * [action]
/// * [consentId]
/// * [variantId]
@BuiltValue()
abstract class UpdatePartnerLinkRequestOneOf1 implements Built<UpdatePartnerLinkRequestOneOf1, UpdatePartnerLinkRequestOneOf1Builder> {
  @BuiltValueField(wireName: r'action')
  UpdatePartnerLinkRequestOneOf1ActionEnum get action;
  // enum actionEnum {  claim,  };

  @BuiltValueField(wireName: r'consentId')
  String get consentId;

  @BuiltValueField(wireName: r'variantId')
  String get variantId;

  UpdatePartnerLinkRequestOneOf1._();

  factory UpdatePartnerLinkRequestOneOf1([void updates(UpdatePartnerLinkRequestOneOf1Builder b)]) = _$UpdatePartnerLinkRequestOneOf1;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(UpdatePartnerLinkRequestOneOf1Builder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<UpdatePartnerLinkRequestOneOf1> get serializer => _$UpdatePartnerLinkRequestOneOf1Serializer();
}

class _$UpdatePartnerLinkRequestOneOf1Serializer implements PrimitiveSerializer<UpdatePartnerLinkRequestOneOf1> {
  @override
  final Iterable<Type> types = const [UpdatePartnerLinkRequestOneOf1, _$UpdatePartnerLinkRequestOneOf1];

  @override
  final String wireName = r'UpdatePartnerLinkRequestOneOf1';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    UpdatePartnerLinkRequestOneOf1 object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'action';
    yield serializers.serialize(
      object.action,
      specifiedType: const FullType(UpdatePartnerLinkRequestOneOf1ActionEnum),
    );
    yield r'consentId';
    yield serializers.serialize(
      object.consentId,
      specifiedType: const FullType(String),
    );
    yield r'variantId';
    yield serializers.serialize(
      object.variantId,
      specifiedType: const FullType(String),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    UpdatePartnerLinkRequestOneOf1 object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required UpdatePartnerLinkRequestOneOf1Builder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'action':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(UpdatePartnerLinkRequestOneOf1ActionEnum),
          ) as UpdatePartnerLinkRequestOneOf1ActionEnum;
          result.action = valueDes;
          break;
        case r'consentId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.consentId = valueDes;
          break;
        case r'variantId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.variantId = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  UpdatePartnerLinkRequestOneOf1 deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = UpdatePartnerLinkRequestOneOf1Builder();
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

class UpdatePartnerLinkRequestOneOf1ActionEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'claim')
  static const UpdatePartnerLinkRequestOneOf1ActionEnum claim = _$updatePartnerLinkRequestOneOf1ActionEnum_claim;

  static Serializer<UpdatePartnerLinkRequestOneOf1ActionEnum> get serializer => _$updatePartnerLinkRequestOneOf1ActionEnumSerializer;

  const UpdatePartnerLinkRequestOneOf1ActionEnum._(String name): super(name);

  static BuiltSet<UpdatePartnerLinkRequestOneOf1ActionEnum> get values => _$updatePartnerLinkRequestOneOf1ActionEnumValues;
  static UpdatePartnerLinkRequestOneOf1ActionEnum valueOf(String name) => _$updatePartnerLinkRequestOneOf1ActionEnumValueOf(name);
}
