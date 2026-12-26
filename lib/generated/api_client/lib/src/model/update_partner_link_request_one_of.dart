//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'update_partner_link_request_one_of.g.dart';

/// UpdatePartnerLinkRequestOneOf
///
/// Properties:
/// * [action]
/// * [consentId]
@BuiltValue()
abstract class UpdatePartnerLinkRequestOneOf implements Built<UpdatePartnerLinkRequestOneOf, UpdatePartnerLinkRequestOneOfBuilder> {
  @BuiltValueField(wireName: r'action')
  UpdatePartnerLinkRequestOneOfActionEnum get action;
  // enum actionEnum {  revoke,  };

  @BuiltValueField(wireName: r'consentId')
  String get consentId;

  UpdatePartnerLinkRequestOneOf._();

  factory UpdatePartnerLinkRequestOneOf([void updates(UpdatePartnerLinkRequestOneOfBuilder b)]) = _$UpdatePartnerLinkRequestOneOf;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(UpdatePartnerLinkRequestOneOfBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<UpdatePartnerLinkRequestOneOf> get serializer => _$UpdatePartnerLinkRequestOneOfSerializer();
}

class _$UpdatePartnerLinkRequestOneOfSerializer implements PrimitiveSerializer<UpdatePartnerLinkRequestOneOf> {
  @override
  final Iterable<Type> types = const [UpdatePartnerLinkRequestOneOf, _$UpdatePartnerLinkRequestOneOf];

  @override
  final String wireName = r'UpdatePartnerLinkRequestOneOf';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    UpdatePartnerLinkRequestOneOf object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'action';
    yield serializers.serialize(
      object.action,
      specifiedType: const FullType(UpdatePartnerLinkRequestOneOfActionEnum),
    );
    yield r'consentId';
    yield serializers.serialize(
      object.consentId,
      specifiedType: const FullType(String),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    UpdatePartnerLinkRequestOneOf object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required UpdatePartnerLinkRequestOneOfBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'action':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(UpdatePartnerLinkRequestOneOfActionEnum),
          ) as UpdatePartnerLinkRequestOneOfActionEnum;
          result.action = valueDes;
          break;
        case r'consentId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.consentId = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  UpdatePartnerLinkRequestOneOf deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = UpdatePartnerLinkRequestOneOfBuilder();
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

class UpdatePartnerLinkRequestOneOfActionEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'revoke')
  static const UpdatePartnerLinkRequestOneOfActionEnum revoke = _$updatePartnerLinkRequestOneOfActionEnum_revoke;

  static Serializer<UpdatePartnerLinkRequestOneOfActionEnum> get serializer => _$updatePartnerLinkRequestOneOfActionEnumSerializer;

  const UpdatePartnerLinkRequestOneOfActionEnum._(String name): super(name);

  static BuiltSet<UpdatePartnerLinkRequestOneOfActionEnum> get values => _$updatePartnerLinkRequestOneOfActionEnumValues;
  static UpdatePartnerLinkRequestOneOfActionEnum valueOf(String name) => _$updatePartnerLinkRequestOneOfActionEnumValueOf(name);
}
