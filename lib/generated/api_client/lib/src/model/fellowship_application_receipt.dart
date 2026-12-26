//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'fellowship_application_receipt.g.dart';

/// FellowshipApplicationReceipt
///
/// Properties:
/// * [id]
/// * [state]
@BuiltValue()
abstract class FellowshipApplicationReceipt implements Built<FellowshipApplicationReceipt, FellowshipApplicationReceiptBuilder> {
  @BuiltValueField(wireName: r'id')
  String get id;

  @BuiltValueField(wireName: r'state')
  FellowshipApplicationReceiptStateEnum get state;
  // enum stateEnum {  submitted,  };

  FellowshipApplicationReceipt._();

  factory FellowshipApplicationReceipt([void updates(FellowshipApplicationReceiptBuilder b)]) = _$FellowshipApplicationReceipt;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(FellowshipApplicationReceiptBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<FellowshipApplicationReceipt> get serializer => _$FellowshipApplicationReceiptSerializer();
}

class _$FellowshipApplicationReceiptSerializer implements PrimitiveSerializer<FellowshipApplicationReceipt> {
  @override
  final Iterable<Type> types = const [FellowshipApplicationReceipt, _$FellowshipApplicationReceipt];

  @override
  final String wireName = r'FellowshipApplicationReceipt';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    FellowshipApplicationReceipt object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'id';
    yield serializers.serialize(
      object.id,
      specifiedType: const FullType(String),
    );
    yield r'state';
    yield serializers.serialize(
      object.state,
      specifiedType: const FullType(FellowshipApplicationReceiptStateEnum),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    FellowshipApplicationReceipt object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required FellowshipApplicationReceiptBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'id':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.id = valueDes;
          break;
        case r'state':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(FellowshipApplicationReceiptStateEnum),
          ) as FellowshipApplicationReceiptStateEnum;
          result.state = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  FellowshipApplicationReceipt deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = FellowshipApplicationReceiptBuilder();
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

class FellowshipApplicationReceiptStateEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'submitted')
  static const FellowshipApplicationReceiptStateEnum submitted = _$fellowshipApplicationReceiptStateEnum_submitted;

  static Serializer<FellowshipApplicationReceiptStateEnum> get serializer => _$fellowshipApplicationReceiptStateEnumSerializer;

  const FellowshipApplicationReceiptStateEnum._(String name): super(name);

  static BuiltSet<FellowshipApplicationReceiptStateEnum> get values => _$fellowshipApplicationReceiptStateEnumValues;
  static FellowshipApplicationReceiptStateEnum valueOf(String name) => _$fellowshipApplicationReceiptStateEnumValueOf(name);
}
