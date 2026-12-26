//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'update_partner_link_request_one_of2.g.dart';

/// UpdatePartnerLinkRequestOneOf2
///
/// Properties:
/// * [action]
/// * [variantId]
/// * [termsVersion]
/// * [expectedRevision]
/// * [invitationToken]
/// * [agree]
@BuiltValue()
abstract class UpdatePartnerLinkRequestOneOf2 implements Built<UpdatePartnerLinkRequestOneOf2, UpdatePartnerLinkRequestOneOf2Builder> {
  @BuiltValueField(wireName: r'action')
  UpdatePartnerLinkRequestOneOf2ActionEnum get action;
  // enum actionEnum {  link,  };

  @BuiltValueField(wireName: r'variantId')
  String get variantId;

  @BuiltValueField(wireName: r'termsVersion')
  String get termsVersion;

  @BuiltValueField(wireName: r'expectedRevision')
  int get expectedRevision;

  @BuiltValueField(wireName: r'invitationToken')
  String get invitationToken;

  @BuiltValueField(wireName: r'agree')
  bool get agree;

  UpdatePartnerLinkRequestOneOf2._();

  factory UpdatePartnerLinkRequestOneOf2([void updates(UpdatePartnerLinkRequestOneOf2Builder b)]) = _$UpdatePartnerLinkRequestOneOf2;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(UpdatePartnerLinkRequestOneOf2Builder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<UpdatePartnerLinkRequestOneOf2> get serializer => _$UpdatePartnerLinkRequestOneOf2Serializer();
}

class _$UpdatePartnerLinkRequestOneOf2Serializer implements PrimitiveSerializer<UpdatePartnerLinkRequestOneOf2> {
  @override
  final Iterable<Type> types = const [UpdatePartnerLinkRequestOneOf2, _$UpdatePartnerLinkRequestOneOf2];

  @override
  final String wireName = r'UpdatePartnerLinkRequestOneOf2';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    UpdatePartnerLinkRequestOneOf2 object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'action';
    yield serializers.serialize(
      object.action,
      specifiedType: const FullType(UpdatePartnerLinkRequestOneOf2ActionEnum),
    );
    yield r'variantId';
    yield serializers.serialize(
      object.variantId,
      specifiedType: const FullType(String),
    );
    yield r'termsVersion';
    yield serializers.serialize(
      object.termsVersion,
      specifiedType: const FullType(String),
    );
    yield r'expectedRevision';
    yield serializers.serialize(
      object.expectedRevision,
      specifiedType: const FullType(int),
    );
    yield r'invitationToken';
    yield serializers.serialize(
      object.invitationToken,
      specifiedType: const FullType(String),
    );
    yield r'agree';
    yield serializers.serialize(
      object.agree,
      specifiedType: const FullType(bool),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    UpdatePartnerLinkRequestOneOf2 object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required UpdatePartnerLinkRequestOneOf2Builder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'action':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(UpdatePartnerLinkRequestOneOf2ActionEnum),
          ) as UpdatePartnerLinkRequestOneOf2ActionEnum;
          result.action = valueDes;
          break;
        case r'variantId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.variantId = valueDes;
          break;
        case r'termsVersion':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.termsVersion = valueDes;
          break;
        case r'expectedRevision':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.expectedRevision = valueDes;
          break;
        case r'invitationToken':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.invitationToken = valueDes;
          break;
        case r'agree':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.agree = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  UpdatePartnerLinkRequestOneOf2 deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = UpdatePartnerLinkRequestOneOf2Builder();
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

class UpdatePartnerLinkRequestOneOf2ActionEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'link')
  static const UpdatePartnerLinkRequestOneOf2ActionEnum link = _$updatePartnerLinkRequestOneOf2ActionEnum_link;

  static Serializer<UpdatePartnerLinkRequestOneOf2ActionEnum> get serializer => _$updatePartnerLinkRequestOneOf2ActionEnumSerializer;

  const UpdatePartnerLinkRequestOneOf2ActionEnum._(String name): super(name);

  static BuiltSet<UpdatePartnerLinkRequestOneOf2ActionEnum> get values => _$updatePartnerLinkRequestOneOf2ActionEnumValues;
  static UpdatePartnerLinkRequestOneOf2ActionEnum valueOf(String name) => _$updatePartnerLinkRequestOneOf2ActionEnumValueOf(name);
}
